const QUEUED_STATUSES = ["ready", "scheduled"];

function sortQueueDocs(docs) {
  return [...docs].sort((a, b) => {
    const posA =
      Number.isFinite(Number(a.queuePosition)) && Number(a.queuePosition) > 0
        ? Number(a.queuePosition)
        : Number.MAX_SAFE_INTEGER;
    const posB =
      Number.isFinite(Number(b.queuePosition)) && Number(b.queuePosition) > 0
        ? Number(b.queuePosition)
        : Number.MAX_SAFE_INTEGER;
    if (posA !== posB) return posA - posB;
    return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
  });
}

async function persistOrder(Model, orderedDocs) {
  if (!orderedDocs.length) return [];
  const ops = orderedDocs.map((doc, idx) => ({
    updateOne: {
      filter: { _id: doc._id },
      update: { $set: { queuePosition: idx + 1 } },
    },
  }));
  await Model.bulkWrite(ops);
  return orderedDocs.map((doc, idx) => ({ ...doc, queuePosition: idx + 1 }));
}

export async function getQueuedItems(Model) {
  const docs = await Model.find({
    status: { $in: QUEUED_STATUSES },
    assetUrl: { $ne: "" },
  }).lean();
  return sortQueueDocs(docs);
}

/**
 * Normalizes all queued items strictly into sequential positions 1..N.
 */
export async function normalizeQueuePositions(Model) {
  const docs = await getQueuedItems(Model);
  return persistOrder(Model, docs);
}

/**
 * Places a newly created queued doc at requestedPosition (1-based) or appends at the end,
 * shifting existing items cleanly so positions are always 1..N with zero gaps/duplicates.
 */
export async function insertIntoQueue(Model, docId, requestedPosition = null) {
  const docs = await getQueuedItems(Model);
  const currentIdx = docs.findIndex((d) => String(d._id) === String(docId));
  if (currentIdx === -1) return docs;

  const [item] = docs.splice(currentIdx, 1);
  const parsedPos = Number(requestedPosition);
  const targetIdx =
    Number.isFinite(parsedPos) && parsedPos >= 1
      ? Math.min(Math.floor(parsedPos) - 1, docs.length)
      : docs.length;

  docs.splice(targetIdx, 0, item);
  return persistOrder(Model, docs);
}

/**
 * Moves an existing queued doc to targetPosition (1..N) and compacts remaining positions.
 */
export async function moveQueueItem(Model, docId, targetPosition) {
  const docs = await getQueuedItems(Model);
  const currentIdx = docs.findIndex((d) => String(d._id) === String(docId));
  if (currentIdx === -1) {
    throw new Error("Queue item not found.");
  }

  const [item] = docs.splice(currentIdx, 1);
  const parsed = Number(targetPosition);
  const clampedIdx = Number.isFinite(parsed)
    ? Math.max(0, Math.min(Math.floor(parsed) - 1, docs.length))
    : currentIdx;

  docs.splice(clampedIdx, 0, item);
  return persistOrder(Model, docs);
}

/**
 * Reorders queued docs according to orderedIds array.
 */
export async function reorderQueueByIds(Model, orderedIds = []) {
  const docs = await getQueuedItems(Model);
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const result = [];
  const used = new Set();

  for (const id of orderedIds) {
    const key = String(id);
    if (byId.has(key) && !used.has(key)) {
      result.push(byId.get(key));
      used.add(key);
    }
  }
  for (const doc of docs) {
    const key = String(doc._id);
    if (!used.has(key)) {
      result.push(doc);
    }
  }
  return persistOrder(Model, result);
}

/**
 * Returns the next item in the queue (lowest queuePosition, i.e., #1 first, then #2, ...).
 */
export async function getNextQueuedItem(Model) {
  const docs = await getQueuedItems(Model);
  if (!docs.length) return null;
  return Model.findById(docs[0]._id);
}
