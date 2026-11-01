import type { HostAdapter, HostEvent, NativeBridge, Operation, Operations, ResourceDocument } from "./contracts.ts";
import { HostError, hostError } from "./contracts.ts";

export function createDesktopAdapter(bridge: NativeBridge): HostAdapter {
  return {
    kind: "desktop",
    async call<K extends Operation>(operation: K, input: Operations[K]["input"]): Promise<Operations[K]["output"]> {
      try { return await bridge.invoke("host_call", { request: { operation, input } }); } catch (error) { throw hostError(error); }
    },
    subscribe(cursor, onEvent, onError) {
      let stopped = false; let unlisten: (() => void) | undefined;
      bridge.listen("host-event", onEvent).then(async stop => {
        if (stopped) { stop(); return; } unlisten = stop;
        try { await bridge.invoke("host_subscribe", { cursor }); } catch (error) { onError(hostError(error)); }
      }).catch(error => onError(hostError(error)));
      return () => { stopped = true; unlisten?.(); };
    },
    openFile: () => bridge.openFile(), saveFile: (name, content) => bridge.saveFile(name, content),
    preference: key => bridge.invoke<string | null>("preference_get", { key }),
    setPreference: (key, value) => bridge.invoke("preference_set", { key, value }),
  };
}
export interface BrowserTransport {
  request(operation: Operation, input: unknown): Promise<unknown>;
  events(cursor: string, onEvent: (event: HostEvent) => void, onError: (error: unknown) => void): () => void;
  openFile(): Promise<ResourceDocument | null>;
  saveFile(name: string, content: string): Promise<void>;
  storage: Pick<Storage, "getItem" | "setItem">;
}
export function createWebAdapter(transport: BrowserTransport): HostAdapter {
  return {
    kind: "web",
    async call<K extends Operation>(operation: K, input: Operations[K]["input"]): Promise<Operations[K]["output"]> {
      try { return await transport.request(operation, input) as Operations[K]["output"]; } catch (error) { throw hostError(error); }
    },
    subscribe: (cursor, onEvent, onError) => transport.events(cursor, onEvent, error => onError(hostError(error))),
    openFile: () => transport.openFile(), saveFile: (name, content) => transport.saveFile(name, content),
    async preference(key) { return transport.storage.getItem(`jt808.${key}`); },
    async setPreference(key, value) { transport.storage.setItem(`jt808.${key}`, value); },
  };
}
export function browserTransport(): BrowserTransport {
  return {
    async request(operation, input) {
      const response = await fetch("/api/v1/rpc", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation, input }) });
      if(response.status===401)window.dispatchEvent(new Event("jt808-auth-required"));
      let data:unknown;
      try { data=await response.json(); } catch {
        throw new HostError({category:response.status===413?"capacity":"io",message:response.status===413?"上传或启动输入超过服务允许的大小。":`执行端返回 HTTP ${response.status}，未提供有效 JSON。`});
      }
      if (!response.ok) throw data;
      return data;
    },
    events(cursor, onEvent, onError) {
      const stream = new EventSource(`/api/v1/events?cursor=${encodeURIComponent(cursor)}`);
      stream.onmessage = event => { try { onEvent(JSON.parse(event.data) as HostEvent); } catch (error) { onError(error); } };
      stream.onerror = () => { stream.close(); onError(new HostError({ category: "network", message: "工作台连接已中断，服务器任务继续运行。" })); };
      return () => stream.close();
    },
    async openFile() {
      return new Promise(resolve => {
        const input = document.createElement("input"); input.type = "file"; input.accept = ".json,application/json";
        input.oncancel = () => resolve(null);
        input.onchange = async () => { const file = input.files?.[0]; resolve(file ? { name: file.name, content: await file.text(), origin: "browser" } : null); };
        input.click();
      });
    },
    async saveFile(name, content) {
      const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    storage: window.localStorage,
  };
}
