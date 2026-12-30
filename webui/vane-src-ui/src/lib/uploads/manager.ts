import path from "path";
import BaseEmbedding from "../models/base/embedding"
import crypto from "crypto"
import fs from 'fs';
import { splitWithOffsets } from "../utils/splitText";
import { profile, validIndex, type IndexedChunk, type IndexManifest } from './indexFormat';
import { PDFParse } from 'pdf-parse';
import { CanvasFactory } from 'pdf-parse/worker';
import officeParser from 'officeparser'

const supportedMimeTypes = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'] as const

type SupportedMimeType = typeof supportedMimeTypes[number];

type UploadManagerParams = {
    embeddingModel: BaseEmbedding<any>;
}

type RecordedFile = {
    id: string;
    name: string;
    filePath: string;
    contentPath: string;
    previousContentPath?: string;
    mimeType?: SupportedMimeType;
    uploadedAt: string;
}

type FileRes = {
    fileName: string;
    fileExtension: string;
    fileId: string;
}

class UploadManager {
    private embeddingModel: BaseEmbedding<any>;
    static uploadsDir = path.join(process.cwd(), 'data', 'uploads');
    static uploadedFilesRecordPath = path.join(this.uploadsDir, 'uploaded_files.json');

    constructor(private params: UploadManagerParams) {
        this.embeddingModel = params.embeddingModel;

        if (!fs.existsSync(UploadManager.uploadsDir)) {
            fs.mkdirSync(UploadManager.uploadsDir, { recursive: true });
        }

        if (!fs.existsSync(UploadManager.uploadedFilesRecordPath)) {
            const data = {
                files: []
            }

            fs.writeFileSync(UploadManager.uploadedFilesRecordPath, JSON.stringify(data, null, 2));
        }
    }

    private static getRecordedFiles(): RecordedFile[] {
        const data = fs.readFileSync(UploadManager.uploadedFilesRecordPath, 'utf-8');
        return JSON.parse(data).files;
    }

    private static addNewRecordedFile(fileRecord: RecordedFile) {
        const currentData = this.getRecordedFiles()

        currentData.push(fileRecord);

        this.saveRecords(currentData);
    }

    static getFile(fileId: string): RecordedFile | null {
        const recordedFiles = this.getRecordedFiles();

        return recordedFiles.find(f => f.id === fileId) || null;
    }

    private static saveRecords(files: RecordedFile[]) {
        const tmp = this.uploadedFilesRecordPath + '.' + crypto.randomUUID() + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify({files}), {flag:'wx'});
        fs.renameSync(tmp, this.uploadedFilesRecordPath);
    }

    private static readIndex(contentPath: string): IndexedChunk[] {
        const {chunks, manifest} = JSON.parse(fs.readFileSync(contentPath,'utf8'));
        if (!Array.isArray(chunks) || !chunks.length ||
            chunks.some(c=>!c || typeof c.content !== 'string' || !c.content.trim())) {
            throw Error('Unreadable attachment index');
        }
        return chunks.map(c=>({...c,manifest}));
    }

    static getFileChunks(fileId: string): IndexedChunk[] {
        const file = this.getFile(fileId);
        if (!file) throw Error('Attachment not found');
        return this.readIndex(file.contentPath);
    }

    private async extractContentAndEmbed(filePath: string, fileType: SupportedMimeType): Promise<string> {
        const identity = this.embeddingModel.indexIdentity;
        if (!identity) throw Error('Embedding model identity required');
        const bytes = fs.readFileSync(filePath);
        const version = crypto.createHash('sha256').update(bytes).digest('hex');
        let units: {page?:number;text:string}[];
        if (fileType === 'application/pdf') {
            const parser = new PDFParse({data:bytes,CanvasFactory});
            try {
                const result = await parser.getText();
                units = result.pages.map(p=>({page:p.num,text:p.text}));
            } finally {
                await parser.destroy();
            }
        } else if (fileType === 'text/plain') {
            units = [{text:bytes.toString('utf8')}];
        } else {
            units = [{text:(await officeParser.parseOffice(bytes)).toText()}];
        }

        const segments = units.flatMap(unit=>splitWithOffsets(unit.text,512,128)
            .filter(part=>part.text.trim())
            .map(({text,start,end})=>({content:text,start,end,page:unit.page})));
        if (!segments.length) throw Error('No readable attachment text');
        const chunks: IndexedChunk[] = [];
        for (let offset=0;offset<segments.length;offset+=16) {
            const batch = segments.slice(offset,offset+16);
            const vectors = await this.embeddingModel.embedText(batch.map(c=>c.content));
            if (vectors.length !== batch.length) throw Error('Attachment vector count mismatch');
            chunks.push(...batch.map((part,i)=>({...part,embedding:vectors[i]})));
        }
        const manifest:IndexManifest = {profile:profile(identity),version,
            dimensions:chunks[0].embedding?.length,count:segments.length};
        if (!validIndex(chunks,manifest)) throw Error('Invalid attachment index');
        // An unreferenced file is never visible to readers, even after a failed write.
        const contentPath = path.join(UploadManager.uploadsDir, crypto.randomUUID()+'.content.json');
        fs.writeFileSync(contentPath,JSON.stringify({manifest,chunks}),{flag:'wx'});
        const checked = UploadManager.readIndex(contentPath);
        if (!validIndex(checked,checked[0].manifest)) throw Error('Attachment index verification failed');
        return contentPath;
    }

    // Rebuilding is explicit. Querying a legacy or incompatible file never calls this.
    async rebuild(fileId:string) {
        const current = UploadManager.getFile(fileId);
        if (!current) throw Error('Attachment not found');
        const extension = path.extname(current.filePath).toLowerCase();
        const type = current.mimeType ?? (extension === '.pdf' ? supportedMimeTypes[0] :
            extension === '.docx' ? supportedMimeTypes[1] : extension === '.txt' ? supportedMimeTypes[2] : null);
        if (!type) throw Error('Unknown attachment type');
        const next = await this.extractContentAndEmbed(current.filePath,type);
        const files = UploadManager.getRecordedFiles();
        const record = files.find(f=>f.id===fileId);
        if (!record || record.contentPath !== current.contentPath) throw Error('Attachment index changed');
        record.previousContentPath = record.contentPath;
        record.contentPath = next;
        UploadManager.saveRecords(files);
    }

    static rollback(fileId:string) {
        const files = this.getRecordedFiles();
        const record = files.find(f=>f.id===fileId);
        if (!record?.previousContentPath) throw Error('No previous index');
        const previous = this.readIndex(record.previousContentPath);
        if (previous[0].manifest && !validIndex(previous,previous[0].manifest)) throw Error('Invalid previous index');
        [record.contentPath,record.previousContentPath] = [record.previousContentPath,record.contentPath];
        this.saveRecords(files);
    }

    async processFiles(files: File[]): Promise<FileRes[]> {
        const processedFiles: FileRes[] = [];

        await Promise.all(files.map(async (file) => {
            if (!(supportedMimeTypes as unknown as string[]).includes(file.type)) {
                throw new Error(`File type ${file.type} not supported`);
            }

            const fileId = crypto.randomBytes(16).toString('hex');

            const fileExtension = file.name.split('.').pop();
            const fileName = `${crypto.randomBytes(16).toString('hex')}.${fileExtension}`;
            const filePath = path.join(UploadManager.uploadsDir, fileName);

            const buffer = Buffer.from(await file.arrayBuffer())

            fs.writeFileSync(filePath, buffer);

            const contentFilePath = await this.extractContentAndEmbed(filePath, file.type as SupportedMimeType);

            const fileRecord: RecordedFile = {
                id: fileId,
                name: file.name,
                mimeType: file.type as SupportedMimeType,
                filePath: filePath,
                contentPath: contentFilePath,
                uploadedAt: new Date().toISOString(),
            }

            UploadManager.addNewRecordedFile(fileRecord);

            processedFiles.push({
                fileExtension: fileExtension || '',
                fileId,
                fileName: file.name
            });
        }))

        return processedFiles;
    }
}

export default UploadManager;
