import { config } from "./config.js";

/**
 * The app's two addresses. The organisation's own people open the console at PUBLIC_HOSTNAME, inside the network.
 * Services and people outside it (Communication Services, Microsoft Teams, Infobip, monitoring tools, partners' agents,
 * Microsoft 365 Copilot, a case's customers and suppliers) reach the app at CALLBACK_HOSTNAME: Azure Front Door's own
 * address while the console is private, else the same name. A copy that isn't hosted is on localhost.
 */
const local = () => `http://localhost:${config.port}`;

/** The console's address, for links the organisation's people open: https://<PUBLIC_HOSTNAME>. */
export const consoleBase = () => (config.publicHost ? `https://${config.publicHost}` : local());

/** The address outside services and people call or open: https://<CALLBACK_HOSTNAME>. */
export const callbackBase = () => (config.callbackHost ? `https://${config.callbackHost}` : local());

export const consoleUrl = (path = "") => `${consoleBase()}${path}`;
export const callbackUrl = (path = "") => `${callbackBase()}${path}`;

/** Whether outside services reach the app at another address than people do (Front Door in front of a private console). */
export const callbackDiffers = () => Boolean(config.callbackHost && config.callbackHost !== config.publicHost);
