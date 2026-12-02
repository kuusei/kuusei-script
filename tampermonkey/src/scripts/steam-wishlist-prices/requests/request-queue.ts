const MAX_ACTIVE_PER_HOST = 3;

type HostQueue = { active: number; waiting: Array<() => void> };
const queues = new Map<string, HostQueue>();

export const queueApiRequest = <T>(url: string, send: () => Promise<T>): Promise<T> => {
  const hostname = new URL(url).hostname;
  let queue = queues.get(hostname);
  if (!queue) {
    queue = { active: 0, waiting: [] };
    queues.set(hostname, queue);
  }
  const host = queue;
  return new Promise((resolve, reject) => {
    const start = async () => {
      host.active += 1;
      try {
        resolve(await send());
      } catch (error) {
        reject(error);
      } finally {
        host.active -= 1;
        const next = host.waiting.shift();
        if (next) next();
        else if (host.active === 0) queues.delete(hostname);
      }
    };
    if (host.active < MAX_ACTIVE_PER_HOST) void start();
    else host.waiting.push(start);
  });
};
