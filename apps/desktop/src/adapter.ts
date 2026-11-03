import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {open, save} from "@tauri-apps/plugin-dialog";
import {readTextFile, writeTextFile} from "@tauri-apps/plugin-fs";
import {createDesktopAdapter} from "@jt808/workbench";
import type {HostEvent} from "@jt808/workbench";

export const adapter = createDesktopAdapter({
    invoke,
    listen: async (event, handler) => listen<HostEvent>(event, event => handler(event.payload)),
    async openFile() {
        const path = await open({multiple: false, filters: [{name: "JSON", extensions: ["json"]}]});
        if (!path) return null;
        const content = await readTextFile(path);
        let profile = false;
        try {
            profile = Array.isArray(JSON.parse(content).groups);
        } catch {
        }
        const resources = profile ? await invoke<Record<string, string>>("local_profile_resources", {path, input: content}) : undefined;
        return {name: path.split(/[\\/]/).pop() ?? path, content, origin: "local", resources};
    },
    async saveFile(name, content) {
        const path = await save({defaultPath: name, filters: [{name: "JSON", extensions: ["json"]}]});
        if (path) await writeTextFile(path, content);
    },
});
