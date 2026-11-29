// The monthly board pack (server/noc/board-pack.js): prepared from the live records, kept, downloaded as PowerPoint, read
// as a print version and emailed to the CEO's office.
import { events, htmlFile, load, overview, pptxFile, prepare, reset, sendPack, start } from "./board-pack.js";
import { dashboards } from "../dashboards.js";

export const service = { name: "boardpack", load, start, reset, events };
// The board pack is the CEO's (Network today › CEO): that dashboard's permission while it is restricted.
const ceo = () => dashboards.permissionFor("executive");

export const routes = [
  {
    method: "GET",
    path: "/api/noc/boardpack",
    permission: ceo,
    label: "The monthly board packs: the one being prepared, the packs kept and what a pack contains",
    handler: () => overview(),
  },
  {
    method: "POST",
    path: "/api/noc/boardpack",
    permission: ceo,
    label: "Prepare the monthly board pack: the month's facts, an AI-written narrative, a QNBN-branded PowerPoint and its print version",
    handler: (req, ctx) => prepare({ by: ctx.by }),
  },
  {
    method: "GET",
    path: "/api/noc/boardpack/:id/pptx",
    file: true,
    permission: ceo,
    label: "Download a board pack as PowerPoint",
    handler: (req) => pptxFile(req.params.id),
  },
  {
    method: "GET",
    path: "/api/noc/boardpack/:id/html",
    html: true,
    permission: ceo,
    label: "A board pack's print version (save it as PDF from the browser)",
    handler: (req) => htmlFile(req.params.id),
  },
  {
    method: "POST",
    path: "/api/noc/boardpack/:id/send",
    permission: "messages.send",
    label: "Email a board pack to the CEO's office, with links to the PowerPoint and the print version",
    handler: (req, ctx) => sendPack(req.params.id, { by: ctx.by }),
  },
];
