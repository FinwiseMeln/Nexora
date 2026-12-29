import ModelRegistry from '@/lib/models/registry';
import { Model } from '@/lib/models/types';
import { NextRequest } from 'next/server';

export const GET = async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  try {
    return Response.json(await new ModelRegistry().getProviderModelCatalog((await params).id));
  } catch { return Response.json({ message: 'Не удалось получить каталог моделей. Проверьте подключение и повторите.' }, { status: 502 }); }
};

export const PUT = async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  try {
    const body = await req.json();
    if (body.type !== 'chat' && body.type !== 'embedding') return Response.json({ message: 'Неверный тип модели' }, { status: 400 });
    await new ModelRegistry().setProviderModelSelection((await params).id, body.type, body.keys);
    return Response.json({ message: 'Выбор моделей сохранён' });
  } catch { return Response.json({ message: 'Не удалось сохранить выбор. Проверьте список моделей.' }, { status: 400 }); }
};

export const POST = async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  try {
    const { id } = await params;

    const body: Partial<Model> & { type: 'embedding' | 'chat' } =
      await req.json();

    if (typeof body.key !== 'string' || !body.key.trim() || typeof body.name !== 'string' || !body.name.trim() || (body.type !== 'chat' && body.type !== 'embedding')) {
      return Response.json(
        {
          message: 'Key and name must be provided',
        },
        {
          status: 400,
        },
      );
    }

    const registry = new ModelRegistry();

    await registry.addProviderModel(id, body.type, body);

    return Response.json(
      {
        message: 'Model added successfully',
      },
      {
        status: 200,
      },
    );
  } catch (err) {
    console.error('An error occurred while adding provider model', err);
    return Response.json(
      {
        message: 'An error has occurred.',
      },
      {
        status: 500,
      },
    );
  }
};

export const DELETE = async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  try {
    const { id } = await params;

    const body: { key: string; type: 'embedding' | 'chat' } = await req.json();

    if (!body.key || (body.type !== 'chat' && body.type !== 'embedding')) {
      return Response.json(
        {
          message: 'Key and name must be provided',
        },
        {
          status: 400,
        },
      );
    }

    const registry = new ModelRegistry();

    await registry.removeProviderModel(id, body.type, body.key);

    return Response.json(
      {
        message: 'Model removed from selection',
      },
      {
        status: 200,
      },
    );
  } catch (err) {
    console.error('An error occurred while deleting provider model', err);
    return Response.json(
      {
        message: 'An error has occurred.',
      },
      {
        status: 500,
      },
    );
  }
};
