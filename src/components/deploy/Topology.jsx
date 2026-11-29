/**
 * The private deployment at a glance: who reaches the app and how, the two subnets, the private endpoints and the Azure
 * services behind them. Drawn in the theme's colours, so it reads in the light and the dark look alike; the page's tables
 * beside it say the same in words.
 */

function Box({ x, y, w, h, kind = "", title, lines = [], mono = false, titleSize = null }) {
  return (
    <g>
      <rect className={`dep-tp-box${kind ? ` is-${kind}` : ""}`} x={x} y={y} width={w} height={h} rx="10" />
      <text className="dep-tp-t" x={x + 12} y={y + 21} style={titleSize ? { fontSize: titleSize } : undefined}>
        {title}
      </text>
      {lines.map((line, i) => (
        <text key={line} className={mono ? "dep-tp-m" : "dep-tp-s"} x={x + 12} y={y + 37 + i * 15}>
          {line}
        </text>
      ))}
    </g>
  );
}

function Chip({ x, y, w, label }) {
  return (
    <g>
      <rect className="dep-tp-chip" x={x} y={y} width={w} height="26" rx="13" />
      <text className="dep-tp-c" x={x + w / 2} y={y + 17} textAnchor="middle">
        {label}
      </text>
    </g>
  );
}

const CALLERS = [
  { y: 58, title: "Communication Services", line: "Call events and audio", to: 150 },
  { y: 124, title: "Microsoft Teams", line: "Messages to the bot", to: 190 },
  { y: 190, title: "Monitoring tools", line: "Alert webhooks", to: 230 },
  { y: 256, title: "Customers, partners", line: "Party update links", to: 270 },
];
const PATHS = ["/api/acs/callbacks", "/ws/acs-media", "/api/teams/messages", "/api/teams/assets/*", "/brand-assets/*", "/api/public/*"];
const WEST = ["Azure AI Search", "Azure SQL Database", "Storage: files and queues", "Container Registry", "Key Vault"];
const ENDPOINT_CHIPS = [
  [480, 346, "AI Services"],
  [480, 378, "AI Search"],
  [480, 410, "Azure SQL"],
  [480, 442, "Storage"],
  [600, 346, "Registry"],
  [600, 378, "Key Vault"],
];

export default function Topology() {
  // Each service in the right-hand column, by the centre of its box: the private endpoints' bus reaches all of them.
  const services = [126, ...WEST.map((_, i) => 205 + i * 36)];
  return (
    <svg className="dep-tp" viewBox="0 0 1040 520" role="img" aria-labelledby="dep-tp-title dep-tp-desc">
      <title id="dep-tp-title">The private deployment</title>
      <desc id="dep-tp-desc">
        Azure Communication Services, Microsoft Teams, monitoring tools and outside parties reach Azure Front Door Premium with its web application firewall, which forwards only six path patterns over Private Link to the Container Apps environment in subnet A of your VNet in West Europe. People on your network reach the same environment through private DNS. From subnet B, private endpoints lead to Azure AI Services in Sweden Central and to AI Search, Azure SQL, Storage, the container registry and Key Vault in West Europe; Azure Maps is reached through your firewall. Communication Services, Email and Event Grid are global; Event Grid puts their events on the storage queues.
      </desc>
      <defs>
        <marker id="dep-tp-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path className="dep-tp-head" d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
        <marker id="dep-tp-arrow-public" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path className="dep-tp-head is-public" d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
        <marker id="dep-tp-arrow-private" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path className="dep-tp-head is-private" d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
      </defs>

      {/* zones */}
      <rect className="dep-tp-zone is-internet" x="12" y="24" width="200" height="316" rx="14" />
      <text className="dep-tp-k" x="26" y="44">
        ON THE INTERNET
      </text>
      <rect className="dep-tp-zone" x="12" y="360" width="200" height="148" rx="14" />
      <text className="dep-tp-k" x="26" y="380">
        YOUR NETWORK
      </text>
      <rect className="dep-tp-zone is-vnet" x="452" y="24" width="280" height="484" rx="14" />
      <text className="dep-tp-k" x="466" y="44">
        YOUR VNET · WEST EUROPE
      </text>
      <text className="dep-tp-s" x="466" y="60">
        Outbound through your firewall
      </text>
      <rect className="dep-tp-zone is-azure" x="762" y="24" width="266" height="484" rx="14" />
      <text className="dep-tp-k" x="776" y="44">
        AZURE SERVICES
      </text>
      <text className="dep-tp-s" x="776" y="60">
        Public network access off
      </text>

      {/* who calls in, and Front Door */}
      {CALLERS.map(({ y, title, line, to }) => (
        <g key={title}>
          <Box x={24} y={y} w={176} h={56} title={title} lines={[line]} />
          <line className="dep-tp-line is-public" x1="200" y1={y + 28} x2="236" y2={to} markerEnd="url(#dep-tp-arrow-public)" />
        </g>
      ))}
      <rect className="dep-tp-box is-edge" x="238" y="112" width="164" height="196" rx="10" />
      <text className="dep-tp-t" x="250" y="136">
        Azure Front Door
      </text>
      <text className="dep-tp-s" x="250" y="152">
        Premium · WAF
      </text>
      <line className="dep-tp-rule" x1="250" y1="164" x2="390" y2="164" />
      <text className="dep-tp-s" x="250" y="182">
        Only these paths
      </text>
      {PATHS.map((path, i) => (
        <text key={path} className="dep-tp-m" x="250" y={198 + i * 16}>
          {path}
        </text>
      ))}
      <text className="dep-tp-s" x="250" y="298">
        Any other path is refused
      </text>

      {/* people, the jump host */}
      <Box x={24} y={392} w={176} h={46} title="People" lines={["The console, in a browser"]} />
      <Box x={24} y={446} w={176} h={50} title="Jump host" lines={["Bastion or VPN · VS Code"]} />
      <path className="dep-tp-line" d="M 200 415 H 432 V 238 H 478" markerEnd="url(#dep-tp-arrow)" />
      <text className="dep-tp-s" x="318" y="406" textAnchor="middle">
        HTTPS · private DNS
      </text>

      {/* Front Door to the environment, over Private Link */}
      <text className="dep-tp-s" x="427" y="196" textAnchor="middle">
        Private
      </text>
      <text className="dep-tp-s" x="427" y="208" textAnchor="middle">
        Link
      </text>
      <line className="dep-tp-line is-public" x1="402" y1="216" x2="478" y2="216" markerEnd="url(#dep-tp-arrow-public)" />

      {/* subnet A: the environment and the app */}
      <rect className="dep-tp-box is-subnet" x="468" y="72" width="248" height="200" rx="12" />
      <text className="dep-tp-t" x="480" y="92">
        Subnet A · /27
      </text>
      <text className="dep-tp-m" x="480" y="108">
        Microsoft.App/environments
      </text>
      <Box x={480} y={118} w={224} h={142} kind="env" title="Container Apps environment" titleSize={11.5} lines={["Internal: a private IP only"]} />
      <Box x={492} y={162} w={200} h={88} kind="app" title="AI Workforce" lines={["One container app · 1 replica", "Managed identity", "Azure Files at /app/data"]} />

      {/* subnet B: the private endpoints */}
      <line className="dep-tp-line" x1="592" y1="272" x2="592" y2="298" markerEnd="url(#dep-tp-arrow)" />
      <rect className="dep-tp-box is-subnet" x="468" y="300" width="248" height="188" rx="12" />
      <text className="dep-tp-t" x="480" y="320">
        Subnet B · /26
      </text>
      <text className="dep-tp-s" x="480" y="336">
        Private endpoints
      </text>
      {ENDPOINT_CHIPS.map(([x, y, label]) => (
        <Chip key={label} x={x} y={y} w={108} label={label} />
      ))}

      {/* the private endpoints' bus to each service */}
      <path className="dep-tp-line is-private" d={`M 716 402 H 786 V ${services[0]}`} />
      {services.map((y) => (
        <line key={y} className="dep-tp-line is-private" x1="786" y1={y} x2="804" y2={y} markerEnd="url(#dep-tp-arrow-private)" />
      ))}

      {/* the services */}
      <text className="dep-tp-k is-region" x="806" y="86">
        SWEDEN CENTRAL
      </text>
      <Box x={806} y={94} w={210} h={64} kind="ai" title="Azure AI Services" lines={["Voice Live · chat · embeddings", "Document Intelligence"]} />
      <text className="dep-tp-k is-region" x="806" y="182">
        WEST EUROPE
      </text>
      {WEST.map((title, i) => (
        <g key={title}>
          <rect className="dep-tp-box" x="806" y={190 + i * 36} width="210" height="30" rx="8" />
          <text className="dep-tp-t is-small" x="818" y={209 + i * 36}>
            {title}
          </text>
        </g>
      ))}
      <text className="dep-tp-k is-region" x="806" y="426">
        GLOBAL
      </text>
      <Box x={806} y={434} w={210} h={62} title="Communication Services" lines={["Email · Event Grid", "Data at rest in Europe"]} />
      <path className="dep-tp-line is-event" d="M 1016 465 H 1022 V 277 H 1018" markerEnd="url(#dep-tp-arrow)">
        <title>Event Grid puts incoming calls, texts, WhatsApp messages and email reports on the storage queues</title>
      </path>
    </svg>
  );
}
