import {createRoot} from "react-dom/client";
import {ProjectApp} from "@jt808/workbench";
import {connection} from "./adapter";
const root=document.getElementById("root");
if(!root)throw new Error("Missing application root");
createRoot(root).render(<ProjectApp connection={connection}/>);
