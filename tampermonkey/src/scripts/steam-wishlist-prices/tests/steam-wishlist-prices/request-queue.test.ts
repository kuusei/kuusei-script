import { test } from "node:test";
import assert from "node:assert/strict";
import { queueApiRequest } from "../../requests/request-queue";

test("a free slot immediately starts the next request on the same host", async () => {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const enqueue = (host: string, id: string) =>
    queueApiRequest(`https://${host}/${id}`, () => new Promise<void>((resolve, reject) => {
      started.push(id);
      finish.set(id, id === "B" ? () => reject(new Error("HTTP 500")) : resolve);
    }));
  const [a, b, c, d, e] = ["A", "B", "C", "D", "E"].map(id => enqueue("api.example.test", id));
  const other = enqueue("other.example.test", "F");
  assert.deepEqual(started, ["A", "B", "C", "F"]);

  finish.get("B")!();
  await assert.rejects(b, /HTTP 500/);
  assert.deepEqual(started, ["A", "B", "C", "F", "D"]);
  finish.get("D")!();
  await d;
  assert.deepEqual(started, ["A", "B", "C", "F", "D", "E"]);

  for (const id of ["A", "C", "E", "F"]) finish.get(id)!();
  await Promise.all([a, c, e, other]);
});
