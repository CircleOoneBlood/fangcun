export class ApiError extends Error {
  constructor(message: string, public code = 'connection') { super(message); }
}
export interface RuntimeOutput {
  output_type: string;
  data?: Record<string, unknown>;
  resources?: Record<string, string>;
}
export interface RunResult {
  status: 'running' | 'done';
  stdout?: string;
  stderr?: string;
  error?: string;
  outputs?: RuntimeOutput[];
  executionCount?: number;
}
export interface KernelEvent { workspaceId: string; noteId: string; blockId: string; result: RunResult }
type Listener = (payload: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
const pending = new Map<string, {resolve: (result: unknown) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout>}>();
let socket: WebSocket | undefined;
let connecting: Promise<void> | undefined;
export let serverInfo: {version: number; python: string; dataDir: string; workspaceParent?: string} | undefined;

export function subscribe(type: string, listener: Listener) {
  const items = listeners.get(type) ?? new Set<Listener>(); items.add(listener); listeners.set(type, items);
  return () => { items.delete(listener); };
}
export function connect(): Promise<void> {
  if (socket?.readyState === WebSocket.OPEN) return Promise.resolve();
  if (connecting) return connecting;
  connecting = (async () => {
    const response = await fetch('/api/session', {credentials:'same-origin', cache:'no-store'});
    if (!response.ok) throw new ApiError('无法连接方寸本地服务');
    serverInfo = await response.json();
    await new Promise<void>((resolve,reject) => {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/ws`);
      const timeout = setTimeout(() => { socket?.close(); reject(new ApiError('本地服务连接超时')); }, 10000);
      socket.onopen = () => { clearTimeout(timeout); resolve(); };
      socket.onerror = () => { clearTimeout(timeout); reject(new ApiError('本地服务连接失败')); };
      socket.onclose = () => {
        for (const task of pending.values()) {clearTimeout(task.timer);task.reject(new ApiError('服务已断开；未保存的内容已保留为恢复草稿'));}
        pending.clear();
      };
      socket.onmessage = event => {
        const message = JSON.parse(event.data);
        const task = message.id && pending.get(message.id);
        if (task) {
          clearTimeout(task.timer);pending.delete(message.id);
          message.type === 'error' ? task.reject(new ApiError(message.error.message,message.error.code)) : task.resolve(message.payload);
        } else {
          listeners.get(message.type)?.forEach(listener => listener(message.payload));
        }
      };
    });
  })().finally(() => { connecting = undefined; });
  return connecting;
}
export async function request<T>(type: string, payload: Record<string, unknown> = {}): Promise<T> {
  await connect();
  return new Promise<T>((resolve,reject) => {
    const id = crypto.randomUUID();
    const timeout = type === 'course.apply' ? 600000 : type === 'kernel.run' ? 330000 :
      ['course.createBook','course.connect','course.preview','course.image'].includes(type) ? 180000 : 60000;
    const timer = setTimeout(() => {pending.delete(id);reject(new ApiError('请求超时，当前编辑仍保留'));},timeout);
    pending.set(id,{resolve: result => resolve(result as T),reject,timer});
    socket!.send(JSON.stringify({id,type,payload}));
  });
}
export async function uploadImage(workspaceId: string, noteId: string, source: string): Promise<string> {
  const blob = await (await fetch(source)).blob();
  const response = await fetch(`/api/upload/${workspaceId}/${noteId}`,{method:'POST',headers:{'Content-Type':blob.type},body:blob});
  const result = await response.json();
  if (!response.ok) throw new ApiError(result.error || '图片保存失败');
  return result.source;
}
