// Run from the repository root. The scraper checks DNS before reaching the fake fetch.
// node webui/tests/vane_unavailable_edition.cjs | docker run --rm -i --pull never --network none --add-host www.guidelinecentral.com:93.184.216.34 --add-host pmc.ncbi.nlm.nih.gov:93.184.216.34 --entrypoint node nexora-vane:b-stage5-1l --input-type=commonjs -
const fs = require('node:fs');
const chat = fs.readFileSync(require.resolve('./vane_chat.cjs'), 'utf8');
const header = chat.slice(0, chat.indexOf('const seen='))
  .replace('search:{}', "search:{searxngURL:'http://search.invalid'}")
  .replace('embeddingModels:[]', "embeddingModels:[{key:'dummy-embedding',name:'Dummy'}]");

async function run() {
  const question = 'Укажите дату гайдлайна и уровень доказательности для людей старше 65 лет с хронической коронарной болезнью.';
  const query = 'ACC AHA chronic coronary disease guideline intervention older than 65';
  const directory = 'https://www.guidelinecentral.com/guidelines/acc/';
  const unavailable = 'https://www.guidelinecentral.com/guideline/2/';
  const old = 'https://pmc.ncbi.nlm.nih.gov/story';
  const title = '2014 ACC/AHA Guideline on Chronic Coronary Disease';
  // A release notice outside the automatically promoted primary publication hosts.
  const notice = {url: 'https://professional.heart.org/en/science-news/ccd',
    title: title.replace('2014', '2023'), content: 'A new edition has been released.'};
  const row = 'III Harm B-R. Routine use of the example treatment is discouraged for adults older than 65 years.';
  const date = 'Published online March 17, 2014.';
  const data = [2014, 2023].map((year, i) => ({
    id: i + 1, title: 'Chronic Coronary Disease', published_at_readable: 'Feb 2, ' + year,
  }));
  const html = body => new Response(body, {headers: {'content-type': 'text/html'}});
  const object = result => Response.json({choices: [{index: 0, finish_reason: 'stop',
    message: {role: 'assistant', content: JSON.stringify(result)}}]});
  const stream = delta => new Response('data: ' + JSON.stringify({choices: [
    {index: 0, delta, finish_reason: 'stop'},
  ]}) + '\n\ndata: [DONE]\n\n', {headers: {'content-type': 'text/event-stream'}});
  const {POST} = (await require('./.next/server/app/api/chat/route.js')).routeModule.userland;

  async function check(mode, scenario) {
    const chatId = mode + '-' + scenario;
    const searchOnly = scenario === 'search-titles';
    const historical = scenario === 'historical' || searchOnly;
    const catalog = JSON.stringify({props: {results: {data: searchOnly ? [] : data}}});
    const snippet = 'UNVERIFIED_SNIPPET from a previously indexed page.';
    const resultsFromSearch = historical
      ? [{url: old, title, content: mode === 'quality' ? 'Guideline' : date + ' ' + row}]
      : scenario === 'failed-snippet'
        ? [{url: unavailable, title: '2023 Chronic Coronary Disease', content: snippet}]
        : [];
    if (searchOnly) resultsFromSearch.push(notice);
    const reads = [], searches = [], stages = [], writers = [], embeddings = [];
    let rounds = 0;
    global.fetch = async (url, opts) => {
      const href = String(url);
      if (href.startsWith('http://search.invalid/search?')) {
        searches.push(new URL(href).searchParams.get('q'));
        return Response.json({results: resultsFromSearch, suggestions: []});
      }
      if (href.startsWith('https://')) {
        reads.push(href);
        if (href === directory) return html(
          "<html><body><div id='gc' data-page='" + catalog + "'></div></body></html>");
        if (href === unavailable) return new Response('UNTRUSTED_ERROR_BODY', {status: 503});
        if (href === old) return html('<html><title>' + title + '</title><body><article><p>' +
          date + ' ' + row + ' ' + 'Background text. '.repeat(60) + '</p></article></body></html>');
        throw Error('Unexpected read ' + href);
      }
      const body = JSON.parse(opts.body);
      if (href.endsWith('/embeddings')) {
        embeddings.push(...body.input);
        return Response.json({data: body.input.map((text, index) => {
          // Both snippets match the query, but are distinct enough to survive deduplication.
          const vector = text === notice.content ? [0.6, 0.8] : [1, 0];
          const embedding = body.encoding_format === 'base64'
            ? Buffer.from(new Float32Array(vector).buffer).toString('base64') : vector;
          return {index, embedding};
        })});
      }
      const stage = new Headers(opts.headers).get('x-vane-stage');
      stages.push(stage);
      if (stage === 'classifier') return object({standaloneFollowUp: question, classification: {
        skipSearch: false, personalSearch: false, academicSearch: false, discussionSearch: false,
        showWeatherWidget: false, showStockWidget: false, showCalculationWidget: false,
      }});
      if (stage === 'researcher') {
        const name = ++rounds === 1 ? 'web_search' : 'done';
        const args = name === 'web_search' ? {type: name, queries: [query]} : {};
        return stream({tool_calls: [{index: 0, type: 'function', id: 'tool' + rounds,
          function: {name, arguments: JSON.stringify(args)}}]});
      }
      if (stage === 'picker') return object({picked_indices: [0]});
      if (stage === 'extractor') return object({items: [
        {id: 0, quote: row, fact: 'Historical recommendation'},
        {id: 0, quote: date, fact: 'Publication date'},
      ]});
      // Track calls even if the researcher catches an exception from this stage.
      if (stage === 'verifier') return object({index: 0, complete: true});
      if (stage === 'writer') {
        writers.push(body.messages);
        return stream({content: 'success'});
      }
      throw Error('Unexpected stage ' + stage);
    };

    const response = await POST(new Request('http://localhost/api/chat', {method: 'POST', body: JSON.stringify({
      message: {chatId, messageId: 'm', content: question}, optimizationMode: mode, sources: ['web'],
      chatModel: {providerId: 'test', key: keys[1]}, embeddingModel: {providerId: 'test', key: 'dummy-embedding'},
    })}));
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(response.status, 200, chatId);
    assert.equal(events.at(-1).type, 'messageEnd', JSON.stringify(events.at(-1)));
    assert.ok(events.some(e => e.block?.type === 'text' && e.block.data === 'success'), chatId);
    assert.deepEqual(searches, [query]);
    if (mode !== 'quality') assert.deepEqual(embeddings, [query, ...resultsFromSearch.map(r => r.content)]);
    const extracted = historical && mode === 'quality';
    const catalogReads = searchOnly ? [directory] : [directory, unavailable];
    assert.deepEqual(reads, extracted ? [...catalogReads, old] : catalogReads);
    assert.equal(stages.filter(s => s === 'extractor').length, Number(extracted));
    assert.equal(writers.length, 1);
    assert.equal(writers[0].at(-1).content, question);
    assert.equal(writers[0][0].role, 'system');
    const prompt = writers[0][0].content;
    assert.deepEqual({verifiedOld: stages.includes('verifier'),
      warned: prompt.includes('A potentially applicable 2023 edition was identified. This lead alone is not evidence.')},
      {verifiedOld: false, warned: true});
    assert.ok(prompt.includes('explicitly report that gap'));
    assert.ok(prompt.includes('Label any earlier grade as historical and do not present it as current.'));
    const failures = prompt.match(/<failed_sources\b[^>]*>([\s\S]*?)<\/failed_sources>/)?.[1];
    assert.equal(failures?.trim(), searchOnly ? '<failed url="' + directory + '" status="empty_text" />'
      : '<failed url="' + unavailable + '" status="http_error" http="503" />');
    assert.doesNotMatch(prompt, /UNTRUSTED_ERROR_BODY|Feb 2, 20/);
    const citations = events.find(e => e.block?.type === 'source').block.data;
    const results = prompt.match(/<result index="\d+"[^>]*>[\s\S]*?<\/result>/g) || [];
    const expectedUrls = historical ? [old] : [];
    if (searchOnly && !extracted) expectedUrls.push(notice.url);
    assert.deepEqual({sourceCards: citations.map(c => c.metadata.url),
      failedResults: results.filter(r => r.includes(unavailable) || r.includes(snippet))},
      {sourceCards: expectedUrls, failedResults: []});
    assert.equal(results.length, expectedUrls.length);
    if (searchOnly && !extracted) assert.ok(results[1].includes('kind="snippet"') && results[1].includes(notice.title));
    if (historical) {
      const kind = extracted ? 'extracted_fact' : 'snippet';
      assert.ok(results[0].includes('index="1" kind="' + kind + '" url="' + old + '"'));
      assert.ok(results[0].includes(row) && results[0].includes(date));
    } else {
      assert.ok(prompt.includes('<no_verified_sources>'));
    }
    console.log('PASS', chatId);
  }
  let failed = 0;
  for (const mode of ['quality', 'balanced', 'speed']) {
    const scenarios = ['empty', 'historical', 'search-titles'];
    if (mode !== 'quality') scenarios.push('failed-snippet');
    for (const scenario of scenarios) {
      try { await check(mode, scenario); }
      catch (err) { failed++; console.error('FAIL', mode + '-' + scenario, err); }
    }
  }
  assert.equal(failed, 0, failed + ' scenarios failed');
}

process.stdout.write(header + '\nsetTimeout(() => {console.error("Test timed out"); process.exit(1)}, 20000).unref();\n' +
  '(' + run.toString() + ')().then(() => process.exit(0), err => {console.error(err); process.exit(1)});\n');
