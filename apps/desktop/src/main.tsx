import { createRoot } from "react-dom/client";
import { Workbench } from "@jt808/workbench";
import {adapter} from "./adapter";

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(<Workbench adapter={adapter} />);

