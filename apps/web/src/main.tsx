import {createRoot} from "react-dom/client";
import {ProjectApp,createProjectConnection,browserProjectTransport} from "@jt808/workbench";
const root=document.getElementById("root");
if(!root)throw new Error("Missing application root");
const connection=createProjectConnection(browserProjectTransport());
createRoot(root).render(<ProjectApp connection={connection}/>);
