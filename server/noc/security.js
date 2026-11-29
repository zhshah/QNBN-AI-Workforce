// Security in QNBN's NOC: the cyber alerts on the management networks (the network management system and its jump hosts,
// the remote fibre test system's servers, the GIS), the operational technology in the central offices (building
// management controllers, the RFTS test heads), the central offices' physical security (badges, CCTV analytics, visitors
// past their approved slot) and their power and cooling. Microsoft Sentinel is the one queue: every alert is a Sentinel
// incident, fed by Defender for Endpoint, Defender for IoT, Entra ID Protection, Purview and the access-control and CCTV
// connectors. The alerts are demonstration data, the same for everyone in a four-hour window of the Doha day (seeded by
// the window), so there are always a few; the visitors are QNBN's own central office access requests and the power and
// cooling the network twin's live sensors. People act on them: Contain starts the NCSA runbook as that person,
// Acknowledge records who has it. People's actions are kept in data/noc-security.json.
import { EventEmitter } from "node:events";
import { NETWORK, networkTwin } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { hash, seeded } from "../qnbn-data.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";

const MIN = 60_000;
const H = 3_600_000;
const DAY = 86_400_000;
const OFFSET = 3 * H;
/** Alerts are drawn per four-hour window of the Doha day: the same for everyone in the window. */
export const WINDOW_MS = 4 * H;
/** The windows shown: the current one and the six before it (the last 24 hours). */
export const LOOKBACK_WINDOWS = 6;
// Sentinel numbers its incidents in order: 4,000 at the start of 2026, six numbers a window after that.
const BASE_WINDOW = Math.floor((Date.parse("2026-01-01T00:00:00+03:00") + OFFSET) / WINDOW_MS);
const BASE_NUMBER = 4000;
/** An alert waiting for a person's go is contained by the SOC shift lead after this long (the standing playbook). */
export const DECISION_TIMEOUT_MS = 6 * H;
const NEW_MS = 15 * MIN;
const KEEP_ACTIONS_MS = 3 * DAY;
export const NCSA_RUNBOOK = "NCSA: suspicious logins on the network management system";
export const NCSA_RULE = "Contain first (disable the account, isolate the host, keep the logs), then report to the National Cyber Security Agency (NCSA) in line with national requirements. Clients' fibre is passive: an incident on a management system does not stop their light.";
const SOC_LEAD = "Daniel Okoye (SOC shift lead)";
const GUARD = "Central office security patrol";
const PLANT_KINDS = new Set(["co", "pop", "landing", "dc"]);
const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
const SEVERITY_LABEL = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
const STATUS_LABEL = { new: "New", active: "Active", acknowledged: "Acknowledged", held: "Containment requested", contained: "Contained", closed: "Closed" };
const OPEN = new Set(["new", "active", "acknowledged", "held"]);

const COS = NETWORK.sites.filter((s) => s.kind === "co");
const SITE = Object.assign(Object.create(null), Object.fromEntries(NETWORK.sites.map((s) => [s.id, s])));
const tagOf = (siteId) => String(siteId ?? "").replace(/^[A-Z]+-/, "");

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const fail = (status, message) => Object.assign(new Error(message), { status });
const iso = (ms) => new Date(ms).toISOString();
const ms = (v) => (typeof v === "number" ? v : v ? Date.parse(v) : NaN);
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const pick = (r, list) => list[Math.floor(r() * list.length) % list.length];
const between = (r, lo, hi) => lo + r() * (hi - lo);
const int = (r, lo, hi) => Math.floor(between(r, lo, hi + 1));
const hhmm = (t) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(t));
const dohaHour = (t) => new Date(t + OFFSET).getUTCHours();
const dohaWeekday = (t) => new Date(t + OFFSET).getUTCDay();
const minutesText = (m) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h${Math.round(m % 60) ? ` ${Math.round(m % 60)} min` : ""}`);
// Addresses from the documentation ranges (RFC 5737): realistic, and never someone's real host.
const external = (r) => `${pick(r, ["203.0.113", "198.51.100", "192.0.2"])}.${int(r, 2, 250)}`;

/** The four-hour window a moment falls in (an index counted from the epoch, Doha time). */
export const windowIndex = (t) => Math.floor((t + OFFSET) / WINDOW_MS);
/** When window `index` starts (epoch milliseconds). */
export const windowStart = (index) => index * WINDOW_MS - OFFSET;
/** The Sentinel incident number of the `k`-th alert of window `index`. */
export const sentinelNumber = (index, k) => BASE_NUMBER + (index - BASE_WINDOW) * 6 + k;

// ---------- the alerts: what Sentinel and its connectors raise, by kind ----------
// Each template draws its details from the window's seeded generator `r`; `w` is the alert's place: its Sentinel number,
// its time and a central office. `decide`: the playbook waits for a person's go (Sentinel automation has done what it
// may do alone); otherwise the SOC triages and closes it after `closeMin` minutes with `closeAs`.
const account = (value, note) => ({ type: "account", value, note });
const address = (value, note) => ({ type: "ip", value, note });
const host = (value, note) => ({ type: "host", value, note });

// Where a sign-in came from: [city, country, network, km from Doha].
const place = (city, country) => (country && country !== city ? `${city}, ${country}` : city);
const COUNTRIES = [
  ["Frankfurt", "Germany", "hosting provider", 3900],
  ["Amsterdam", "the Netherlands", "VPN exit", 4500],
  ["Istanbul", "Türkiye", "mobile network", 2950],
  ["Singapore", "Singapore", "cloud host", 6250],
  ["Bucharest", "Romania", "hosting provider", 3300],
];

const CYBER_DECIDE = [
  function bruteForce(r, w) {
    const fails = int(r, 140, 380);
    const minutes = int(r, 6, 17);
    const src = external(r);
    const [city, country, network] = pick(r, COUNTRIES);
    return {
      kind: "brute-force",
      severity: "high",
      title: "Brute force, then a successful sign-in on NMS jump host JH-02",
      detail: `${fails} failed logins in ${minutes} minutes from ${src} (${place(city, country)} · ${network}), then 1 successful login as svc-nms-backup and a new admin session on JH-02, the jump host into the network management system.`,
      product: "Microsoft Defender for Endpoint",
      rule: "Brute force followed by a successful sign-in",
      tactics: ["Credential access", "Initial access"],
      techniques: [["T1110.001", "Password guessing"], ["T1078", "Valid accounts"]],
      asset: { id: "JH-02", name: "NMS jump host JH-02", site: "CO-WB" },
      entities: [account("svc-nms-backup", "service account · MFA not enforced"), address(src, place(city, country)), host("JH-02", "10.20.4.12 · NMS management network")],
      interim: "Sentinel automation ended the session and blocked further sign-ins from the address",
      waiting: "Isolating JH-02 stops remote NMS access through it: the duty NOC manager gives the go",
      playbook: ["Disable svc-nms-backup", "Isolate JH-02 from the NMS network", "Keep the logs for forensics", "Report to the National CERT (NCSA)"],
      ncsa: "required",
      alarm: `CRITICAL SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}): ${fails} failed logins then 1 successful login to NMS jump host JH-02 from ${src}; a new admin session was opened. Suspicious login on the network management system.`,
      decide: true,
    };
  },
  function impossibleTravel(r, w) {
    const user = `noc.eng${String(int(r, 3, 24)).padStart(2, "0")}@qnbn.qa`;
    const gap = int(r, 21, 58);
    const src = external(r);
    const [city, country, network, km] = pick(r, COUNTRIES);
    return {
      kind: "impossible-travel",
      severity: "medium",
      title: `Impossible travel: ${user} signed in from Doha and ${city} ${gap} minutes apart`,
      detail: `A sign-in to the NMS web console from QNBN's network in Doha, then one from ${src} (${place(city, country)} · ${network}) ${gap} minutes later, about ${km.toLocaleString("en-US")} km away. The second session opened the NMS fault-management view.`,
      product: "Microsoft Entra ID Protection",
      rule: "Impossible travel to an atypical location",
      tactics: ["Initial access"],
      techniques: [["T1078", "Valid accounts"]],
      asset: { id: "NMS-WEB", name: "NMS web console", site: "CO-WB" },
      entities: [account(user, "NOC engineer on shift"), address(src, place(city, country)), address("10.20.1.40", "Doha · QNBN NOC")],
      interim: "Entra ID Protection marked the user high-risk: the next sign-in must pass MFA again",
      waiting: "Revoking the engineer's sessions logs out a NOC engineer on shift: the duty NOC manager decides",
      playbook: ["Revoke the account's sessions", "Reset the password with MFA", "Check the NMS audit log for changes", "Report to the NCSA if it is confirmed"],
      ncsa: "if-confirmed",
      alarm: `MAJOR SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}): impossible travel — ${user} signed in to the network management system from Doha and from ${city} ${gap} minutes apart. Suspicious login on the NMS.`,
      decide: true,
    };
  },
  function newAdmin(r, w) {
    const name = `nms_adm${int(r, 2, 9)}`;
    return {
      kind: "new-admin",
      severity: "high",
      title: "A new account was added to the NMS administrators outside change control",
      detail: `${name} was created by svc-provisioning at ${hhmm(w.at)} and added to NMS-Admins on the network management system; no change request in the change calendar covers it.`,
      product: "Microsoft Sentinel UEBA",
      rule: "User added to a privileged group outside change control",
      tactics: ["Persistence", "Privilege escalation"],
      techniques: [["T1136.002", "Create account: domain account"], ["T1098", "Account manipulation"]],
      asset: { id: "NMS-AD", name: "NMS directory (NMS-Admins)", site: "CO-WB" },
      entities: [account(name, "new · member of NMS-Admins"), account("svc-provisioning", "service account that created it"), host("NMS-DC-01", "10.20.2.10 · NMS directory")],
      interim: "Sentinel automation disabled sign-in for the new account",
      waiting: "Deleting the account and rotating svc-provisioning pauses NMS provisioning: the duty NOC manager gives the go",
      playbook: [`Remove ${name} from NMS-Admins and delete it`, "Rotate svc-provisioning's credential", "Review every NMS change since it was created", "Report to the National CERT (NCSA)"],
      ncsa: "required",
      alarm: `CRITICAL SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}): a new admin account ${name} was added to the network management system outside change control. Possible intrusion on the NMS.`,
      decide: true,
    };
  },
  function rftsSignin(r, w) {
    const [server, siteId] = pick(r, [["RFTS-SRV-01", "CO-MS"], ["RFTS-SRV-02", "CO-LS"]]);
    const count = int(r, 2, 5);
    const src = external(r);
    const [city, country] = pick(r, COUNTRIES);
    return {
      kind: "rfts-signin",
      severity: "high",
      title: `Fibre test system server ${server}: SSH sign-ins from a country never seen for otdr-admin`,
      detail: `${count} successful SSH sign-ins as otdr-admin on ${server}, the remote fibre test system's server at ${SITE[siteId].name}, from ${src} (${place(city, country)}) at ${hhmm(w.at)}; the account normally signs in from the NOC's jump hosts in the day.`,
      product: "Microsoft Defender for Cloud (Azure Arc)",
      rule: "Anomalous SSH sign-in to a critical server",
      tactics: ["Initial access", "Lateral movement"],
      techniques: [["T1021.004", "Remote services: SSH"], ["T1078", "Valid accounts"]],
      asset: { id: server, name: `RFTS server ${server}`, site: siteId },
      entities: [account("otdr-admin", "RFTS administrator"), address(src, place(city, country)), host(server, `${SITE[siteId].name} · fibre monitoring`)],
      interim: "Defender for Cloud's just-in-time access closed SSH from the internet",
      waiting: "Isolating the RFTS server pauses fibre monitoring on its routes for the forensic copy: the duty NOC manager decides",
      playbook: ["Disable otdr-admin's SSH key", `Isolate ${server} from the management network`, "Check that the OTDR test schedules and alarm thresholds are unchanged", "Report to the National CERT (NCSA)"],
      ncsa: "required",
      alarm: `CRITICAL SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}): suspicious login — SSH sign-ins as otdr-admin on the fibre monitoring server ${server} from ${src}. Intrusion on the management network.`,
      decide: true,
    };
  },
];
const CYBER_OTHER = [
  function exfiltrationBlocked(r, w) {
    const size = between(r, 1.2, 3.9).toFixed(1);
    const file = pick(r, ["QNBN_routes_Doha_2026.kmz", "trunk_ducts_north_ring.dwg", "UGN_circuit_inventory.xlsx", "closure_survey_LUS-WB-02.zip"]);
    const station = `GIS-WS-${String(int(r, 3, 18)).padStart(2, "0")}`;
    return {
      kind: "exfiltration-blocked",
      severity: "medium",
      title: `Data exfiltration blocked: ${size} GB of fibre route data to a personal cloud drive`,
      detail: `Microsoft Purview DLP and Defender for Endpoint blocked the upload of ${file} (labelled QNBN Confidential · Network) from GIS workstation ${station} to a personal cloud storage site. Nothing left the network.`,
      product: "Microsoft Purview DLP · Defender for Endpoint",
      rule: "Sensitive file upload to personal cloud storage blocked",
      tactics: ["Exfiltration"],
      techniques: [["T1567.002", "Exfiltration to cloud storage"]],
      asset: { id: station, name: `GIS workstation ${station}`, site: "CO-MS" },
      entities: [account(`gis.planner${String(int(r, 1, 9)).padStart(2, "0")}@qnbn.qa`, "network planning"), { type: "file", value: file, note: `${size} GB · QNBN Confidential` }, host(station, "Msheireb CO · planning floor")],
      playbook: ["Confirm with the user's manager", "Delete the local copy", "Keep the DLP evidence"],
      ncsa: "not-required",
      blocked: true,
      closeMin: int(r, 90, 230),
      closeAs: pick(r, ["True positive · blocked by DLP: a mistaken personal backup, the local copy deleted and the user briefed", "True positive · blocked by DLP: the user's manager confirmed no intent; access to the route library reviewed"]),
      alarm: `MAJOR SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}): data exfiltration of fibre route data blocked on ${station}. Possible intrusion on the planning network.`,
    };
  },
  function passwordSpray(r, w) {
    const attempts = int(r, 900, 2400);
    const accounts = int(r, 180, 520);
    const sources = int(r, 30, 90);
    return {
      kind: "password-spray",
      severity: "medium",
      title: `Password spray against the client trouble-ticket portal: ${attempts.toLocaleString("en-US")} attempts on ${accounts} accounts`,
      detail: `${attempts.toLocaleString("en-US")} sign-in attempts across ${accounts} client accounts of the TT web portal from ${sources} addresses in ${int(r, 7, 15)} minutes, a few tries per account to stay under the lockout.`,
      product: "Azure Front Door WAF · Microsoft Entra External ID",
      rule: "Password spray against an internet-facing application",
      tactics: ["Credential access"],
      techniques: [["T1110.003", "Password spraying"]],
      asset: { id: "TT-PORTAL", name: "Client TT web portal", site: "CO-MS" },
      entities: [{ type: "app", value: "tt.qnbn.qa", note: "client trouble-ticket portal" }, address(external(r), `one of ${sources} sources`)],
      playbook: ["Rate-limit the sources at the WAF", "Check for any successful sign-in", "Remind clients to use MFA"],
      ncsa: "not-required",
      blocked: true,
      closeMin: int(r, 70, 200),
      closeAs: "True positive · blocked by the WAF rate limit and smart lockout; no client account was compromised",
      alarm: `MAJOR SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}): password spray against the client trouble-ticket portal. Suspicious login attempts.`,
    };
  },
  function atypicalTravel(r, w) {
    const user = `noc.eng${String(int(r, 3, 24)).padStart(2, "0")}@qnbn.qa`;
    const city = pick(r, ["Dubai", "Muscat", "Riyadh", "Manama"]);
    return {
      kind: "atypical-sign-in",
      severity: "low",
      title: `Atypical sign-in: ${user} from ${city}`,
      detail: `${user} signed in to the NMS web console from ${city} through the corporate VPN, the first time from there in 90 days; MFA passed on a registered device.`,
      product: "Microsoft Entra ID Protection",
      rule: "Atypical sign-in location",
      tactics: ["Initial access"],
      techniques: [["T1078", "Valid accounts"]],
      asset: { id: "NMS-WEB", name: "NMS web console", site: "CO-WB" },
      entities: [account(user, "NOC engineer"), { type: "location", value: city, note: "corporate VPN · MFA passed" }],
      playbook: ["Confirm the travel with the engineer's manager"],
      ncsa: "not-required",
      closeMin: int(r, 45, 120),
      closeAs: "Benign positive · approved travel for a vendor visit; MFA on a registered device",
      alarm: `MINOR SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}): atypical sign-in to the NMS by ${user} from ${city}.`,
    };
  },
];

const OT = [
  function modbusWrite(r, w) {
    const plc = `BMS-${tagOf(w.co.id)}-PLC02`;
    const src = `10.40.${int(r, 10, 30)}.${int(r, 20, 220)}`;
    return {
      kind: "ot-modbus-write",
      severity: "high",
      title: `Unauthorised Modbus write to the BMS controller at ${w.co.name}: CRAC-2 setpoint 21 → 27 °C`,
      detail: `Defender for IoT's sensor on the ${w.co.name} building-management network saw a Modbus/TCP write (function 06) from ${src}, which is not an engineering workstation, to ${plc}: CRAC-2's supply-air setpoint went from 21 to 27 °C. The BMS put it back; the hall is stable.`,
      product: "Microsoft Defender for IoT",
      rule: "Unauthorized PLC parameter change",
      tactics: ["Impair process control"],
      techniques: [["T0836", "Modify parameter"], ["T0855", "Unauthorized command message"]],
      asset: { id: plc, name: `BMS controller ${plc}`, site: w.co.id },
      entities: [{ type: "device", value: plc, note: `${w.co.name} · cooling control` }, address(src, "unknown host on the BMS network"), { type: "protocol", value: "Modbus/TCP 502", note: "write single register" }],
      interim: "The BMS restored the setpoint; Defender for IoT is watching the source",
      waiting: "Locking the controller's writes stops Gulf MEP Services' remote tuning too: the duty NOC manager gives the go",
      playbook: ["Block the source on the OT firewall", `Lock ${plc}'s write access`, `Check every cooling setpoint at ${w.co.name}`, "Report to the National CERT (NCSA)"],
      ncsa: "required",
      alarm: `CRITICAL SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}, Defender for IoT): unauthorised Modbus write to the building-management controller ${plc} at ${w.co.name}; a setpoint was changed. Intrusion on the central office OT network.`,
      decide: true,
    };
  },
  function newDevice(r, w) {
    const mac = `3C:52:82:${[0, 0, 0].map(() => int(r, 16, 255).toString(16).toUpperCase().padStart(2, "0")).join(":")}`;
    return {
      kind: "ot-new-device",
      severity: "medium",
      title: `New device on the RFTS test-head network at ${w.co.name}`,
      detail: `Defender for IoT found a device it has never seen (MAC ${mac}, a Windows laptop) on the VLAN of the OTDR test heads at ${w.co.name}; it polled two test heads over SNMP.`,
      product: "Microsoft Defender for IoT",
      rule: "New asset detected on an OT network",
      tactics: ["Discovery"],
      techniques: [["T0846", "Remote system discovery"]],
      asset: { id: `OTU-${tagOf(w.co.id)}`, name: `RFTS test heads · ${w.co.name}`, site: w.co.id },
      entities: [{ type: "device", value: mac, note: "Windows laptop · first seen" }, { type: "network", value: `VLAN 214 · ${w.co.name}`, note: "OTDR test heads" }],
      playbook: ["Identify the laptop's owner", "Add it to the asset inventory or block the port"],
      ncsa: "not-required",
      closeMin: int(r, 80, 210),
      closeAs: "Benign positive · Gulf FiberWorks' splicing laptop under change CHG-26-0412; added to the asset inventory",
      alarm: `MAJOR SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}, Defender for IoT): a new device on the fibre test-head network at ${w.co.name}. Possible intrusion.`,
    };
  },
  function firmwareChange(r, w) {
    const otu = `OTU-${tagOf(w.co.id)}-0${int(r, 1, 6)}`;
    return {
      kind: "ot-firmware",
      severity: "medium",
      title: `OTDR test head ${otu}: firmware changed outside a change window`,
      detail: `Defender for IoT saw ${otu} at ${w.co.name} restart with firmware 7.3.0 (it had 7.2.1) at ${hhmm(w.at)}; no change request covers it.`,
      product: "Microsoft Defender for IoT",
      rule: "Firmware version changed",
      tactics: ["Persistence"],
      techniques: [["T0839", "Module firmware"]],
      asset: { id: otu, name: `OTDR test head ${otu}`, site: w.co.id },
      entities: [{ type: "device", value: otu, note: `${w.co.name} · RFTS` }, { type: "firmware", value: "7.2.1 → 7.3.0", note: "outside change control" }],
      playbook: ["Confirm the update with the RFTS vendor", "Verify the test schedules and thresholds", "Raise a retrospective change"],
      ncsa: "not-required",
      closeMin: int(r, 100, 230),
      closeAs: "True positive · the vendor's remote update; approved retrospectively and the test schedules verified",
      alarm: `MAJOR SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}, Defender for IoT): firmware changed on OTDR test head ${otu} at ${w.co.name} outside a change window.`,
    };
  },
  function bacnetScan(r, w) {
    return {
      kind: "ot-scan",
      severity: "low",
      title: `BACnet/IP scan on the building-management network at ${w.co.name}`,
      detail: `An engineering laptop sent BACnet "Who-Is" to every controller on the ${w.co.name} BMS network (${int(r, 40, 120)} devices answered).`,
      product: "Microsoft Defender for IoT",
      rule: "Scan on an OT network",
      tactics: ["Discovery"],
      techniques: [["T0846", "Remote system discovery"]],
      asset: { id: `BMS-${tagOf(w.co.id)}`, name: `BMS network · ${w.co.name}`, site: w.co.id },
      entities: [{ type: "device", value: `ENG-LT-${int(r, 10, 60)}`, note: "Gulf MEP Services engineering laptop" }],
      playbook: ["Confirm the commissioning work with Central Office Facilities"],
      ncsa: "not-required",
      closeMin: int(r, 45, 120),
      closeAs: "Benign positive · Gulf MEP Services' commissioning tool during the cooling upgrade",
      alarm: `MINOR SECURITY ALERT · SOC/SIEM (Microsoft Sentinel incident ${w.number}, Defender for IoT): BACnet scan on the building-management network at ${w.co.name}.`,
    };
  },
];
const HOLDERS = ["Gulf FiberWorks splicing crew B (contractor)", "Gulf MEP Services technician (contractor)", "Al Waab Civil Contracting site supervisor (contractor)", "Ooredoo field engineer (client)", "Vodafone Qatar field engineer (client)"];
const PHYSICAL_NIGHT = [
  function badgeOutOfHours(r, w) {
    const badge = `40-${int(r, 1010, 1980)}`;
    const holder = pick(r, HOLDERS);
    const door = pick(r, ["cable chamber", "main entrance", "generator room", "meet-me room"]);
    return {
      kind: "badge-out-of-hours",
      severity: "medium",
      title: `Badge used out of hours at ${w.co.name}: ${door} door at ${hhmm(w.at)}`,
      detail: `Badge ${badge} (${holder}) was presented at the ${door} door at ${hhmm(w.at)} with no approved access slot. The door controller refused it and camera ${tagOf(w.co.id)}-CAM-0${int(r, 1, 9)} recorded the attempt.`,
      product: "Central office access control → Microsoft Sentinel",
      rule: "Badge use outside an approved access slot",
      tactics: ["Physical access"],
      techniques: [],
      asset: { id: `${tagOf(w.co.id)}-DOOR`, name: `${w.co.name} · ${door} door`, site: w.co.id },
      entities: [{ type: "badge", value: badge, note: holder }, { type: "door", value: `${door} door`, note: "entry refused" }],
      playbook: ["The patrol checks the site", "Central Office Facilities confirms the visit or suspends the badge"],
      ncsa: "not-required",
      closeMin: int(r, 35, 95),
      closeAs: pick(r, ["Verified · night splicing crew on an emergency change; the duty NOC manager approved access", "Badge suspended · the contractor's access ended last week; Central Office Facilities informed the contractor"]),
      by: GUARD,
    };
  },
];
const PHYSICAL_DAY = [
  function tailgating(r, w) {
    const camera = `${tagOf(w.co.id)}-CAM-0${int(r, 1, 9)}`;
    return {
      kind: "tailgating",
      severity: "medium",
      title: `Tailgating at ${w.co.name}: two people entered the meet-me room on one badge`,
      detail: `CCTV analytics on camera ${camera} counted two people through the meet-me room door at ${hhmm(w.at)} for one badge swipe.`,
      product: "CCTV analytics → Microsoft Sentinel",
      rule: "Tailgating detected",
      tactics: ["Physical access"],
      techniques: [],
      asset: { id: `${tagOf(w.co.id)}-MMR`, name: `${w.co.name} · meet-me room`, site: w.co.id },
      entities: [{ type: "camera", value: camera, note: "people counting" }, { type: "door", value: "meet-me room door", note: "1 swipe, 2 people" }],
      playbook: ["The patrol checks who is in the room", "Remind the escort to badge every visitor"],
      ncsa: "not-required",
      closeMin: int(r, 40, 100),
      closeAs: "Verified · an escorted client visitor; the escort was reminded to badge every visitor",
      by: GUARD,
    };
  },
  function doorHeld(r, w) {
    const minutes = int(r, 4, 11);
    return {
      kind: "door-held",
      severity: "low",
      title: `${w.co.name}: generator room door held open for ${minutes} minutes`,
      detail: `The generator room door at ${w.co.name} stayed open for ${minutes} minutes at ${hhmm(w.at)} (door contact alarm).`,
      product: "Central office access control → Microsoft Sentinel",
      rule: "Door held open",
      tactics: ["Physical access"],
      techniques: [],
      asset: { id: `${tagOf(w.co.id)}-GEN`, name: `${w.co.name} · generator room`, site: w.co.id },
      entities: [{ type: "door", value: "generator room door", note: `open ${minutes} min` }],
      playbook: ["The patrol checks the door"],
      ncsa: "not-required",
      closeMin: int(r, 20, 50),
      closeAs: "Closed · Gulf MEP Services moving battery trolleys for the UPS work",
      by: GUARD,
    };
  },
];

const DOMAIN = new Map([...CYBER_DECIDE, ...CYBER_OTHER].map((t) => [t, "cyber"]).concat(OT.map((t) => [t, "ot"]), [...PHYSICAL_NIGHT, ...PHYSICAL_DAY].map((t) => [t, "physical"])));

/**
 * The alerts of one four-hour window, all of them (even those later than now): always one alert that needs a person's
 * decision (they take turns through the day), often a second cyber alert, an OT alert and a physical one. Deterministic:
 * the window's index is the seed.
 */
export function windowAlerts(index) {
  const r = seeded(hash(`noc-security:${index}`));
  const start = windowStart(index);
  const hour = dohaHour(start);
  const weekend = [5, 6].includes(dohaWeekday(start));
  // Out of hours: before 06:30 or after 19:00, and Fridays and Saturdays.
  const night = hour >= 20 || hour < 4;
  const early = hour === 4;
  const plan = [{ tpl: CYBER_DECIDE[(index + int(r, 0, 2)) % CYBER_DECIDE.length], at: between(r, 6, 80) }];
  if (r() < 0.6) plan.push({ tpl: pick(r, CYBER_OTHER), at: between(r, 30, 225) });
  const ot = r();
  if (ot < 0.62) plan.push({ tpl: ot < 0.2 ? OT[0] : pick(r, OT.slice(1)), at: between(r, 15, 225) });
  const phys = r();
  if (night || weekend || early) {
    if (phys < 0.75) plan.push({ tpl: PHYSICAL_NIGHT[0], at: early ? between(r, 10, 140) : between(r, 15, 225) });
  } else if (phys < 0.55) plan.push({ tpl: pick(r, PHYSICAL_DAY), at: between(r, 15, 225) });
  return plan.map(({ tpl, at }, k) => {
    const number = sentinelNumber(index, k);
    const time = Math.round(start + at * MIN);
    const co = pick(r, COS);
    const { closeMin, ...fields } = tpl(r, { index, number, at: time, co });
    return { id: `SEC-${number}`, number, window: index, domain: DOMAIN.get(tpl), at: iso(time), ...fields, decide: Boolean(fields.decide), triageMin: fields.decide ? null : closeMin };
  });
}
// ---------- visitors past their approved slot (QNBN's central office access requests) ----------
/**
 * Visitors who stayed past their approved central office slot, from the access requests of the last 7 days: the badge
 * system flags a visit 10 minutes after its slot ends while the badges are still in, until they leave.
 */
export function visitorAlerts({ access = [], now = Date.now() } = {}) {
  const ended = access.filter((a) => a.status === "Completed" && ms(a.slotEndAt) <= now && ms(a.slotEndAt) > now - 7 * DAY).sort((x, y) => ms(y.slotEndAt) - ms(x.slotEndAt));
  let chosen = ended.filter((a) => hash(a.id) % 3 !== 1);
  if (!chosen.length && ended.length) chosen = [ended[0]];
  return chosen.slice(0, 3).flatMap((a) => {
    const over = 15 + (hash(`${a.id}:overstay`) % 56);
    const end = ms(a.slotEndAt);
    const flagged = end + 10 * MIN;
    if (flagged > now) return [];
    const left = end + over * MIN;
    const who = [a.clientName ?? a.client, a.contact].filter(Boolean).join(" · ");
    return [
      {
        id: `VIS-${a.id}`,
        number: null,
        window: windowIndex(flagged),
        domain: "physical",
        kind: "visitor-overstay",
        severity: over > 45 ? "medium" : "low",
        at: iso(flagged),
        title: `Visitor past the approved slot at ${a.siteName}: ${who}`,
        detail: `Access request ${a.id} (${a.purpose}, ${a.visitors} visitor${a.visitors === 1 ? "" : "s"}) was approved for ${hhmm(ms(a.slotStartAt))}–${hhmm(end)}. The badges were still in 10 minutes after the slot ended${now >= left ? `; they left at ${hhmm(left)}` : ""}.`,
        product: "Central office access control · QNBN access requests",
        rule: "Visitor past the approved access slot",
        tactics: ["Physical access"],
        techniques: [],
        asset: { id: a.site, name: a.siteName, site: a.site },
        entities: [{ type: "access", value: a.id, note: `${a.siteName} · ${hhmm(ms(a.slotStartAt))}–${hhmm(end)}` }, { type: "visitor", value: who, note: `${a.visitors} badge${a.visitors === 1 ? "" : "s"} · ${a.escort ?? "QNBN escort"}` }],
        playbook: ["The escort asks the visitors to finish and sign out", "Central Office Facilities notes it on the client's access record"],
        ncsa: "not-required",
        decide: false,
        triageMin: over - 10,
        closeAs: `Left at ${hhmm(left)}, ${over} minutes past the slot, with the QNBN escort`,
        by: GUARD,
        access: { id: a.id, client: a.client, clientName: a.clientName ?? null, contact: a.contact ?? null, visitors: a.visitors, purpose: a.purpose, slotStartAt: a.slotStartAt, slotEndAt: a.slotEndAt, overMin: over },
      },
    ];
  });
}

// ---------- power and cooling in the central offices (the network twin's site sensors) ----------
/** The twin's state as these views read it (the live twin by default; the tests pass fixtures built from NETWORK). */
export function twinState(twin = networkTwin) {
  const st = twin.states({ segments: NETWORK.segments.map((s) => s.id), sites: NETWORK.sites.filter((s) => PLANT_KINDS.has(s.kind)).map((s) => s.id), closures: NETWORK.closures.map((c) => c.id) });
  return { segments: Object.values(st.segments ?? {}), sites: Object.values(st.sites ?? {}), closures: Object.values(st.closures ?? {}), incidents: st.incidents ?? [] };
}
export const EMPTY_TWIN = { segments: [], sites: [], closures: [], incidents: [] };

const worse = (a, b) => (["ok", "warning", "critical"].indexOf(b) > ["ok", "warning", "critical"].indexOf(a) ? b : a);
/** Each central office's mains, generator, batteries and hall temperature, with its state (and any other site on batteries). */
export function plantStatus({ twin = EMPTY_TWIN } = {}) {
  return (twin.sites ?? [])
    .filter((s) => SITE[s.id] && (SITE[s.id].kind === "co" || s.status === "battery" || s.mains === false))
    .map((s) => {
      const site = SITE[s.id];
      const onBattery = s.status === "battery" || s.mains === false;
      const battery = round(s.battery ?? 100, 1);
      const temperature = s.temperature == null ? null : round(s.temperature, 1);
      const generator = s.generator ?? (onBattery ? "failed" : "standby");
      let status = "ok";
      const notes = [];
      if (onBattery) {
        status = "critical";
        notes.push(`On batteries${s.since ? ` since ${hhmm(ms(s.since))}` : ""}: mains failed${generator === "failed" ? " and the standby generator did not start" : ""}`);
      }
      if (temperature != null && temperature >= 28) {
        status = "critical";
        notes.push(`Hall at ${temperature} °C (limit 27 °C)`);
      } else if (temperature != null && temperature >= 26) {
        status = worse(status, "warning");
        notes.push(`Hall warming: ${temperature} °C`);
      }
      if (battery < 40) status = "critical";
      else if (battery < 90 && !onBattery) {
        status = worse(status, "warning");
        notes.push(`Batteries recharging (${battery}%)`);
      }
      const incident = (twin.incidents ?? []).find((i) => i.target === s.id && i.kind === "power" && i.status !== "resolved") ?? null;
      return {
        id: s.id,
        name: site.name,
        kind: site.kind,
        status,
        mains: !onBattery,
        generator,
        battery,
        // The alarm's own estimate: about three hours on a full string at this load.
        runtimeMin: onBattery ? Math.max(0, Math.round((battery / 96) * 180)) : null,
        temperature,
        load: s.load == null ? null : Math.round(s.load),
        since: s.since ?? null,
        notes,
        incident: incident ? { id: incident.id, title: incident.title, missionId: incident.missionId ?? null, runbook: incident.runbook ?? null } : null,
      };
    })
    .sort((a, b) => ["critical", "warning", "ok"].indexOf(a.status) - ["critical", "warning", "ok"].indexOf(b.status) || a.name.localeCompare(b.name));
}

/** The plant conditions that need someone: a central office on batteries, a hall too warm. */
function plantAlerts(plant, now, firstSeen) {
  return plant
    .filter((p) => p.status !== "ok")
    .map((p) => {
      const power = !p.mains;
      const id = power ? `PLT-${p.id}-${p.since ? Math.floor(ms(p.since) / MIN).toString(36).toUpperCase() : "P"}` : `PLT-${p.id}-T${new Date(now + OFFSET).toISOString().slice(0, 10).replace(/-/g, "")}`;
      const at = power && p.since ? ms(p.since) : (firstSeen?.[id] ?? now);
      return {
        id,
        number: null,
        window: windowIndex(at),
        domain: "plant",
        kind: power ? "power" : "cooling",
        severity: p.status === "critical" ? "critical" : "medium",
        at: iso(at),
        title: power ? `${p.name} on batteries: mains and generator failed` : `${p.name}: hall at ${p.temperature} °C`,
        detail: [...p.notes, power ? `Batteries at ${p.battery}%, about ${minutesText(p.runtimeMin ?? 0)} left at this load; hall ${p.temperature ?? "–"} °C.` : `Mains on, generator ${p.generator}, batteries ${p.battery}%.`].join(". "),
        product: "Central office BMS · network twin",
        rule: power ? "Central office on batteries" : "Hall temperature high",
        tactics: [],
        techniques: [],
        asset: { id: p.id, name: p.name, site: p.id },
        entities: [{ type: "sensor", value: `Batteries ${p.battery}%`, note: power ? "discharging" : "float" }, { type: "sensor", value: `Hall ${p.temperature ?? "–"} °C`, note: p.load != null ? `load ${p.load}%` : "" }],
        playbook: power ? ["Gulf MEP Services to start the generator or bring a portable one", "Kahramaa for the mains", "Shed non-critical load to stretch the batteries"] : ["Check the CRAC units and put the standby unit on duty", "Gulf MEP Services to the hall"],
        ncsa: "not-required",
        decide: false,
        triageMin: null,
        missionId: p.incident?.missionId ?? null,
        runbook: p.incident?.runbook ?? null,
        plant: { status: p.status, battery: p.battery, temperature: p.temperature, generator: p.generator, runtimeMin: p.runtimeMin },
      };
    });
}
// ---------- where each alert stands: the SOC's triage and people's actions ----------
/** The NCSA reporting duty for an alert, as it stands. */
function ncsaOf(a, status, by, action, mission) {
  if (a.ncsa === "not-required") return { state: "not-required", text: a.domain === "cyber" || a.domain === "ot" ? "No report needed: nothing reached a critical system" : "No report needed" };
  if (action?.missionId) {
    if (mission?.reference) return { state: "reported", reference: mission.reference, text: `Reported to the National CERT · ${mission.reference}` };
    if (mission?.status === "completed") return { state: "reported", reference: null, text: "Reported to the National CERT through the runbook" };
    return { state: "reporting", reference: null, text: `Sam is containing it and reporting to the National CERT (mission ${action.missionId})` };
  }
  if (status === "contained" && by === SOC_LEAD) {
    const reference = `NCSA-IR-${new Date(ms(a.at) + OFFSET).getUTCFullYear()}-${String(a.number % 10000).padStart(4, "0")}`;
    return a.ncsa === "required" ? { state: "reported", reference, text: `Reported to the National CERT by the SOC · ${reference}` } : { state: "not-required", text: "Not confirmed as an intrusion: no report needed" };
  }
  if (status === "closed") return { state: "not-required", text: "Closed by the SOC: nothing to report" };
  return a.ncsa === "required" ? { state: "due", reference: null, text: "Contain first, then report to the National CERT (NCSA)" } : { state: "if-confirmed", reference: null, text: "Report to the NCSA if the SOC confirms an intrusion" };
}

/** An alert with its status at `now`: Sentinel's triage and the person's action (`action`) and its mission (`mission`). */
export function alertAt(a, now, action = null, mission = null) {
  const at = ms(a.at);
  const age = Math.max(0, now - at);
  let status;
  let doneAt = null;
  let by = null;
  let outcome = null;
  if (action?.status === "contained") {
    status = "contained";
    doneAt = action.at;
    by = action.by;
    outcome = action.statusText ?? `Contained by ${action.by}`;
  } else if (a.decide && age >= DECISION_TIMEOUT_MS) {
    status = "contained";
    doneAt = iso(at + DECISION_TIMEOUT_MS);
    by = SOC_LEAD;
    outcome = "Contained by the SOC shift lead under the standing playbook (no decision within 6 hours)";
  } else if (!a.decide && a.triageMin != null && age >= a.triageMin * MIN) {
    status = "closed";
    doneAt = iso(at + a.triageMin * MIN);
    by = a.by ?? SOC_LEAD;
    outcome = a.closeAs ?? "Closed by the SOC";
  } else if (action?.status === "held") status = "held";
  else if (action?.status === "acknowledged") status = "acknowledged";
  else status = age < NEW_MS ? "new" : "active";
  const open = OPEN.has(status);
  const containable = open && (a.domain === "cyber" || a.domain === "ot");
  // The first containment: Sentinel automation's interim action (a minute or two), a block as it happened, or the full one.
  const interimAt = a.interim ? at + (1 + (a.number % 3)) * MIN : null;
  const firstContainedAt = a.blocked ? at : interimAt && interimAt <= now ? interimAt : status === "contained" && doneAt ? ms(doneAt) : null;
  const timeline = [{ at: a.at, label: `${a.product}: ${a.rule}` }];
  if (interimAt && interimAt <= now) timeline.push({ at: iso(interimAt), label: `Interim containment: ${a.interim}` });
  if (a.blocked) timeline.push({ at: a.at, label: "Blocked as it happened" });
  if (action?.ackAt) timeline.push({ at: action.ackAt, label: `Acknowledged by ${action.ackBy}${action.note ? `: ${action.note}` : ""}` });
  if (action?.containAt && action.status !== "contained") timeline.push({ at: action.containAt, label: action.statusText ?? `Containment requested by ${action.containBy}` });
  if (doneAt) timeline.push({ at: doneAt, label: outcome });
  timeline.sort((x, y) => ms(x.at) - ms(y.at));
  const ncsa = ncsaOf(a, status, by, action, mission);
  const { alarm, ...rest } = a;
  return {
    ...rest,
    sentinel: a.number ? { number: a.number, label: `Sentinel #${a.number}` } : null,
    severityLabel: SEVERITY_LABEL[a.severity] ?? a.severity,
    site: a.asset?.site ? { id: a.asset.site, name: SITE[a.asset.site]?.name ?? a.asset.site } : null,
    status,
    statusLabel: status === "active" && a.decide ? "Waiting for a decision" : STATUS_LABEL[status],
    open,
    ageMin: Math.round(age / MIN),
    doneAt,
    by,
    outcome,
    minutesToContain: firstContainedAt != null && (a.domain === "cyber" || a.domain === "ot") ? round((firstContainedAt - at) / MIN, 1) : null,
    decisionMin: action?.status === "contained" && action.containAt ? Math.round((ms(action.containAt) - at) / MIN) : null,
    ncsa,
    missionId: action?.missionId ?? a.missionId ?? null,
    mission: mission ? { id: mission.id, status: mission.status, statusText: mission.statusText ?? null, reference: mission.reference ?? null } : null,
    action: action ? { status: action.status, by: action.by, at: action.at, ackBy: action.ackBy ?? null, ackAt: action.ackAt ?? null, note: action.note ?? null, alarmId: action.alarmId ?? null, runbook: action.runbook ?? null, statusText: action.statusText ?? null } : null,
    actions: { contain: containable, ack: open && status !== "acknowledged" },
    // What Contain sends: the SIEM alarm that starts the NCSA runbook.
    containAlarm: containable ? alarm : null,
    timeline,
  };
}

const SOURCES = [
  { id: "sentinel", name: "Microsoft Sentinel", detail: "SIEM and SOAR: one incident queue, playbooks and UEBA", match: /sentinel/i },
  { id: "endpoint", name: "Microsoft Defender for Endpoint and for Cloud", detail: "NMS jump hosts, RFTS and GIS servers, workstations", match: /defender for (endpoint|cloud)/i },
  { id: "iot", name: "Microsoft Defender for IoT", detail: "OT sensors on each central office's BMS and RFTS test-head networks", match: /defender for iot/i },
  { id: "entra", name: "Microsoft Entra ID Protection", detail: "Risky sign-ins to the NMS and the client portals", match: /entra/i },
  { id: "purview", name: "Microsoft Purview DLP", detail: "Route data, circuit inventories and client records", match: /purview/i },
  { id: "access", name: "Central office access control", detail: "Badge readers and door contacts in the six central offices", match: /access control/i },
  { id: "cctv", name: "CCTV analytics", detail: "People counting and tailgating at the meet-me rooms", match: /cctv/i },
  { id: "bms", name: "Central office BMS (network twin)", detail: "Mains, generators, batteries and hall temperature", match: /bms/i },
];

const sortAlerts = (list) => list.sort((a, b) => Number(b.open) - Number(a.open) || (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) || ms(b.at) - ms(a.at));

/**
 * Everything the Security tab shows at `now`: the last 24 hours of alerts (cyber, OT, physical, plant) with where each
 * stands, the central offices' power and cooling, who is in a central office, and the totals. Pure: the access requests,
 * the twin's state, people's actions and their missions are passed in.
 */
export function securityItems({ now = Date.now(), access = [], twin = EMPTY_TWIN, actions = {}, missions = {}, firstSeen = {} } = {}) {
  const current = windowIndex(now);
  const raw = [];
  for (let i = current - LOOKBACK_WINDOWS; i <= current; i++) raw.push(...windowAlerts(i));
  const plant = plantStatus({ twin });
  const all = [...raw.filter((a) => ms(a.at) <= now && ms(a.at) > now - DAY), ...visitorAlerts({ access, now }).filter((a) => ms(a.at) > now - 2 * DAY), ...plantAlerts(plant, now, firstSeen)];
  const alerts = sortAlerts(all.map((a) => alertAt(a, now, actions[a.id] ?? null, missions[actions[a.id]?.missionId] ?? null)));
  const open = alerts.filter((a) => a.open);
  const count = (list, key, value) => list.filter((a) => a[key] === value).length;
  const contained = alerts.filter((a) => a.status === "contained");
  const timed = alerts.filter((a) => a.minutesToContain != null);
  const decided = alerts.filter((a) => a.decisionMin != null);
  const sentinel = alerts.filter((a) => a.sentinel);
  const onSite = access.filter((a) => a.status === "On site").map((a) => ({ id: a.id, site: a.site, siteName: a.siteName, client: a.clientName ?? a.client, contact: a.contact ?? null, visitors: a.visitors, purpose: a.purpose, slotStartAt: a.slotStartAt, slotEndAt: a.slotEndAt }));
  const today = new Date(now + OFFSET).toISOString().slice(0, 10);
  const later = access.filter((a) => a.status === "Approved" && new Date(ms(a.slotStartAt) + OFFSET).toISOString().slice(0, 10) === today && ms(a.slotStartAt) > now).map((a) => ({ id: a.id, site: a.site, siteName: a.siteName, client: a.clientName ?? a.client, contact: a.contact ?? null, visitors: a.visitors, purpose: a.purpose, slotStartAt: a.slotStartAt, slotEndAt: a.slotEndAt }));
  return {
    at: iso(now),
    clock: hhmm(now),
    window: { index: current, from: iso(windowStart(current)), to: iso(windowStart(current + 1)), hours: WINDOW_MS / H },
    summary: {
      open: open.length,
      bySeverity: { critical: count(open, "severity", "critical"), high: count(open, "severity", "high"), medium: count(open, "severity", "medium"), low: count(open, "severity", "low") },
      cyber: count(open, "domain", "cyber"),
      ot: count(open, "domain", "ot"),
      physical: count(open, "domain", "physical"),
      plant: plant.filter((p) => p.status !== "ok").length,
      waiting: open.filter((a) => a.decide && ["new", "active"].includes(a.status)).length,
      acknowledged: count(open, "status", "acknowledged"),
      sentinel24h: sentinel.length,
      contained24h: contained.length,
      closed24h: count(alerts, "status", "closed"),
      // Mean time to contain: from detection to the first containment (automation's interim action, a block, a person).
      mttcMin: timed.length ? round(timed.reduce((s, a) => s + a.minutesToContain, 0) / timed.length, 1) : null,
      decisionMin: decided.length ? Math.round(decided.reduce((s, a) => s + a.decisionMin, 0) / decided.length) : null,
      byPeople: decided.length,
      ncsaDue: alerts.filter((a) => a.ncsa.state === "due").length,
      ncsaReported: alerts.filter((a) => a.ncsa.state === "reported").length,
    },
    alerts,
    cyber: alerts.filter((a) => a.domain === "cyber"),
    ot: alerts.filter((a) => a.domain === "ot"),
    physical: alerts.filter((a) => a.domain === "physical"),
    plantAlerts: alerts.filter((a) => a.domain === "plant"),
    plant,
    visitors: { onSite, later },
    sources: SOURCES.map(({ match, ...s }) => ({ ...s, alerts24h: all.filter((a) => match.test(a.product ?? "")).length })),
    ncsa: { runbook: NCSA_RUNBOOK, rule: NCSA_RULE },
  };
}

/** The open cyber and OT alerts as a 0-100 risk (for the network risk index): what each adds, the worst first. */
export function cyberRisk(view) {
  const WEIGHT = { critical: 34, high: 26, medium: 12, low: 4 };
  const items = (view?.alerts ?? [])
    .filter((a) => a.open && (a.domain === "cyber" || a.domain === "ot"))
    .map((a) => ({ id: a.id, label: a.title, detail: `${a.sentinel?.label ?? a.id} · ${a.severityLabel} · ${a.statusLabel}`, points: round((WEIGHT[a.severity] ?? 8) * (a.status === "acknowledged" ? 0.5 : a.status === "held" ? 0.7 : 1), 1), tone: a.severity === "high" || a.severity === "critical" ? "bad" : "warn" }))
    .sort((x, y) => y.points - x.points);
  return { score: Math.min(100, Math.round(items.reduce((s, x) => s + x.points, 0))), items };
}
// ---------- the service: people's actions, kept, and the live view ----------
/** The NCSA reference a runbook's mission captured (its call to the National CERT), if any. */
function referenceOf(w) {
  for (const entry of [...(w?.data?.log ?? [])].reverse()) {
    const found = Object.entries(entry?.answers ?? {}).find(([k]) => /ncsa reference/i.test(k));
    if (found?.[1]) return clip(found[1], 40);
  }
  return null;
}

class SecurityService extends EventEmitter {
  #state = { actions: {} };
  #write = null;
  #timer = null;
  #signature = "";
  #seen = new Map();

  async load() {
    const data = await readJson(nocFile("security"));
    if (data?.version === 1 && data.actions && typeof data.actions === "object") this.#state = { actions: data.actions };
  }

  /** Checks every minute (and when the twin changes) whether an alert appeared or moved on: the consoles are told. */
  start() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.#check().catch(() => {}), MIN);
    this.#timer.unref?.();
    networkTwin.on?.("change", () => this.#check().catch(() => {}));
    this.#check().catch(() => {});
  }

  async reset() {
    this.#state = { actions: {} };
    this.#seen.clear();
    await this.#save();
    this.#signature = "";
    this.emit("change");
  }

  #save() {
    const cutoff = Date.now() - KEEP_ACTIONS_MS;
    for (const [id, a] of Object.entries(this.#state.actions)) if (!(a.kept > cutoff)) delete this.#state.actions[id];
    this.#write ??= writeQueue(nocFile("security"), "noc-security");
    return this.#write(JSON.stringify({ version: 1, actions: this.#state.actions }, null, 1));
  }

  async #check() {
    const v = await this.view();
    const signature = `${v.alerts.map((a) => `${a.id}:${a.status}`).join("|")}#${v.plant.map((p) => `${p.id}:${p.status}`).join("|")}`;
    if (signature === this.#signature) return;
    const first = !this.#signature;
    this.#signature = signature;
    if (!first) this.emit("change");
  }

  async #missions() {
    const ids = [...new Set(Object.values(this.#state.actions).map((a) => a.missionId).filter(Boolean))];
    if (!ids.length) return {};
    try {
      const { workflows } = await import("../workflows.js");
      return Object.fromEntries(
        ids
          .map((id) => [id, workflows.get(id)])
          .filter(([, w]) => w)
          .map(([id, w]) => [id, { id, status: w.status, statusText: w.statusText ?? null, reference: referenceOf(w) }]),
      );
    } catch {
      return {};
    }
  }

  /** The Security tab at `now`, from the live records: the access requests, the twin and people's actions. */
  async view({ now = Date.now() } = {}) {
    let access = [];
    try {
      access = qnbn.accessRequests({ days: 7, limit: 200 }).items;
    } catch {
      access = [];
    }
    let twin = EMPTY_TWIN;
    try {
      twin = twinState();
    } catch {
      twin = EMPTY_TWIN;
    }
    const out = securityItems({ now, access, twin, actions: this.#state.actions, missions: await this.#missions(), firstSeen: Object.fromEntries(this.#seen) });
    for (const a of out.plantAlerts) if (!this.#seen.has(a.id)) this.#seen.set(a.id, ms(a.at));
    for (const id of [...this.#seen.keys()]) if (!out.plantAlerts.some((a) => a.id === id)) this.#seen.delete(id);
    return out;
  }

  async #find(id) {
    const key = clip(id, 40);
    const view = await this.view();
    const alert = view.alerts.find((a) => a.id === key);
    if (!alert) throw fail(404, `No security alert ${key || "with that ID"} in the last 24 hours`);
    return alert;
  }

  /**
   * Contain: the SIEM alarm of the alert is raised as the person (ctx.asOperator), which starts the NCSA runbook ("NCSA:
   * suspicious logins on the network management system"): Sam contains, confirms with the SOC, reports to the National
   * CERT and the duty NOC manager gets the summary.
   */
  async contain(id, ctx = {}) {
    const alert = await this.#find(id);
    if (alert.status === "contained") throw fail(409, `${alert.id} is already contained (${alert.by ?? "the SOC"}${alert.doneAt ? `, ${hhmm(ms(alert.doneAt))}` : ""})`);
    if (!alert.actions.contain || !alert.containAlarm) {
      if (alert.domain === "physical" || alert.domain === "plant") throw fail(409, `${alert.id} is a ${alert.domain === "plant" ? "power and cooling" : "physical security"} alert: acknowledge it; the central office team deals with it on site`);
      throw fail(409, `${alert.id} is ${String(alert.statusLabel).toLowerCase()}: nothing to contain`);
    }
    const { networkAlarms } = await import("../network-alarms.js");
    const runbook = networkAlarms.view?.().runbooks?.find((r) => r.name === NCSA_RUNBOOK) ?? null;
    const raise = () => networkAlarms.raise({ text: alert.containAlarm, channel: "console", from: ctx.by ?? null, scenarioId: runbook?.id ?? null });
    const alarm = typeof ctx.asOperator === "function" ? await ctx.asOperator(raise) : await raise();
    const started = ["started", "joined"].includes(alarm.status);
    if (alarm.missionId) await joinAlert(alarm.missionId, alert);
    const now = new Date().toISOString();
    const who = ctx.by ?? "The duty NOC manager";
    const prev = this.#state.actions[alert.id] ?? {};
    this.#state.actions[alert.id] = { ...prev, status: started ? "contained" : "held", by: who, at: now, containBy: who, containAt: now, alarmId: alarm.id, missionId: alarm.missionId ?? null, runbook: alarm.scenarioName ?? runbook?.name ?? null, statusText: started ? `Contained by ${who}: ${alarm.statusText}` : alarm.statusText, kept: Date.now() };
    await this.#save();
    this.emit("change");
    const after = (await this.view()).alerts.find((a) => a.id === alert.id) ?? null;
    return { alert: after, alarm: { id: alarm.id, status: alarm.status, statusText: alarm.statusText, missionId: alarm.missionId ?? null, runbook: alarm.scenarioName ?? null, reply: alarm.reply ?? null } };
  }

  /** Acknowledge: the person has it (the SOC and the patrol see who). */
  async acknowledge(id, ctx = {}, { note = "" } = {}) {
    const alert = await this.#find(id);
    if (!alert.open) throw fail(409, `${alert.id} is ${String(alert.statusLabel).toLowerCase()}${alert.by ? ` (${alert.by})` : ""}: nothing to acknowledge`);
    if (alert.status === "acknowledged") throw fail(409, `${alert.id} was already acknowledged by ${alert.action?.ackBy ?? "someone"}${alert.action?.ackAt ? ` at ${hhmm(ms(alert.action.ackAt))}` : ""}`);
    const now = new Date().toISOString();
    const who = ctx.by ?? "The duty NOC manager";
    const prev = this.#state.actions[alert.id] ?? {};
    this.#state.actions[alert.id] = { ...prev, status: prev.status === "held" ? "held" : "acknowledged", by: prev.by ?? who, at: prev.at ?? now, ackBy: who, ackAt: now, note: clip(note, 200) || null, kept: Date.now() };
    await this.#save();
    this.emit("change");
    return { alert: (await this.view()).alerts.find((a) => a.id === alert.id) ?? null };
  }
}

/**
 * The containment mission joins its alert in the AI workforce's view (server/noc/workforce.js finds missions by their
 * context), so the Security tab's panel shows Sam's work with the SOC; a mission with a context keeps it.
 */
async function joinAlert(missionId, alert) {
  try {
    const { workflows } = await import("../workflows.js");
    const w = workflows.get(missionId);
    if (!w || w.data?.context) return;
    await workflows.update(missionId, (x) => {
      if (x.data?.context) return false;
      x.data = { ...(x.data ?? {}), context: { kind: "security-alert", id: alert.id, label: clip(`Contain: ${alert.title}`, 120), service: null, playbook: null, area: "noc" } };
    });
  } catch (error) {
    console.error("[noc security] the containment mission could not join its alert:", error.message);
  }
}

/** The Security service (its "change" reaches the consoles as noc.security.updated). */
export const security = new SecurityService();
/** The Security tab's view, live. */
export const securityView = (options) => security.view(options);