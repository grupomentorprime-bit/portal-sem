/**
 * Índice único compuesto sobre un campo opcional.
 * Un índice `sparse` compuesto también indexa los documentos sin ese campo,
 * así que el segundo documento sin valor choca con el primero.
 */

import type { Collection, Document } from "mongodb";

function errorCode(error: unknown): number | undefined {
  return (error as { code?: number }).code;
}

const pending = new Map<string, Promise<"created" | "exists">>();

export function ensureOptionalUniqueIndex(
  collection: Collection<Document>,
  keys: Record<string, 1 | -1>,
  name: string,
  optionalField: string
): Promise<"created" | "exists"> {
  const id = `${collection.namespace}:${name}`;
  const running = pending.get(id);
  if (running) return running;
  const task = replaceLegacyIndex(collection, keys, name, optionalField).finally(() => {
    pending.delete(id);
  });
  pending.set(id, task);
  return task;
}

async function replaceLegacyIndex(
  collection: Collection<Document>,
  keys: Record<string, 1 | -1>,
  name: string,
  optionalField: string
): Promise<"created" | "exists"> {
  const options = {
    name,
    unique: true,
    partialFilterExpression: { [optionalField]: { $type: "string" } },
  };
  try {
    await collection.createIndex(keys, options);
    return "created";
  } catch (error) {
    const code = errorCode(error);
    if (code !== 85 && code !== 86) throw error;
  }

  const indexes = await collection.indexes();
  const legacy = indexes.find((index) => index.name === name && index.sparse);
  if (!legacy) return "exists";

  try {
    await collection.dropIndex(name);
  } catch (error) {
    if (errorCode(error) !== 27) throw error;
  }
  await collection.createIndex(keys, options);
  return "created";
}
