import { defineMessages, templates } from "./message-wording.js";

/**
 * What the app says in Microsoft Teams, in the organisation's words (Admin › Messages): the welcome and help cards,
 * approvals (their notifications, the approvals list, a card whose approval is gone, the email when Teams cannot reach
 * anyone), refusals and commands, assigning a job, the AI agents' chat cards, a rate change's outcome and the test
 * message. server/teams.js fills them in when it writes a card, so a saved change reaches the next one. The defaults are
 * the words the code always used; the layout and the data stay in the code. The approval card's own words are in
 * server/teams-cards.js (approvalWords) and the error cards' in server/teams.js (teamsMessages).
 */

const NAME = ["The person's first name", "Mariam"];
const FULL_NAME = ["The person's full name", "Mariam Al-Sulaiti"];
const PRODUCT = ["The product's name", "QNBN AI Workforce"];
const ORGANISATION = ["The organisation's name", "QNBN"];
const AGENT = ["The AI agent's name", "Layla"];
const KICKER = ["What kind of approval it is", "Purchase order approval"];
const TITLE = ["What it is about", "PO-2026-00012 · QAR 650"];
const COUNT = ["How many", "2"];

export const welcomeWords = defineMessages({
  id: "messages.teams.welcome",
  title: "Microsoft Teams: welcome and help",
  description: "The card a person gets when they add the app in Teams and when they say help: what the app does, its commands, who they are in Access management and the buttons; and the card a team gets when the app is added to it.",
  fields: [
    ...templates({ name: NAME, product: PRODUCT, organisation: ORGANISATION }, [
      { key: "kicker", label: "Above the title", required: true, max: 60, default: "Welcome" },
      { key: "title", label: "Title", required: true, max: 200, default: "Welcome, {{name}}" },
      { key: "subtitle", label: "Under the title", max: 200, default: "{{product}} · {{organisation}}" },
      { key: "intro", label: "What the app does", help: "While people chat with the AI agents in Teams (Admin › Microsoft Teams)", required: true, default: "I bring the AI workforce to Teams: talk to the AI agents by name, decide approvals right here, get alerts when a mission needs a person or completes, a VIP arrival brief, a daily digest, and answers to your questions." },
      { key: "introNoAgents", label: "What the app does, without the AI agents", help: "While the AI agents don't chat in Teams", required: true, default: "I bring the AI workforce to Teams: decide approvals right here, get alerts when a mission needs a person or completes, a VIP arrival brief, a daily digest, and answers to your questions." },
      { key: "noRole", label: "Someone with no role yet", required: true, max: 400, default: "You have no role in Access management yet: an administrator can give you one, then approvals and answers come here." },
      { key: "summary", label: "Notification", help: "What Teams shows when the welcome arrives, for a person or a team", required: true, max: 200, default: "Welcome to {{product}}" },
      { key: "helpSummary", label: "Notification, help", help: "When someone says help", required: true, max: 200, default: "What I can do" },
    ]),
    ...templates({ roles: ["Their roles in Access management", "General Manager"], limit: ["Their approval limit", "QAR 5,000"] }, [
      { key: "you", label: "Who they are", help: "Someone whose role does not approve", required: true, max: 400, default: "In Access management you are {{roles}}." },
      { key: "youApprover", label: "Who they are, an approver", required: true, max: 400, default: "In Access management you are {{roles}}: approval cards come to you here up to {{limit}}." },
      { key: "youApproverNoLimit", label: "Who they are, an approver without a limit", required: true, max: 400, default: "In Access management you are {{roles}}: approval cards come to you here, with no limit." },
    ]),
    ...templates({ kinds: ["The kinds of approval they are a designated approver for", "rate changes, purchase orders"] }, [
      { key: "designated", label: "A designated approver", help: "Follows who they are", required: true, max: 300, default: "You are a designated approver for {{kinds}}." },
    ]),
    ...templates({ example: ["An AI agent's name", "Layla"] }, [
      { key: "agentsLine", label: "Talking to the AI agents", help: "Left out while the AI agents don't chat in Teams", required: true, default: "Talk to an AI agent by name: “{{example}}, how many rooms are free tonight?” (the chat stays with them until you name another or say “back to the assistant”), or ask “who's on duty?”." },
    ]),
    ...templates({}, [{ key: "askLine", label: "Asking a question", required: true, default: "Or just ask a question in your own words: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources." }]),
    ...templates({ product: PRODUCT, team: ["The team's name", "Network Operations"] }, [
      { key: "teamTitle", label: "A team: title", required: true, max: 200, default: "{{product}} is in {{team}}" },
      { key: "teamSubtitle", label: "A team: under the title", max: 200, default: "Alerts and the daily digest come to this channel" },
      { key: "teamIntro", label: "A team: what the app does there", required: true, max: 400, default: "Mention me with a question or a command. Approvals go to each approver's own chat with the app." },
    ]),
    ...templates({}, [
      { key: "roster", label: "Button: who's on duty", required: true, max: 40, default: "Who's on duty" },
      { key: "status", label: "Button: status", required: true, max: 40, default: "Status" },
      { key: "approvals", label: "Button: approvals", required: true, max: 40, default: "Approvals" },
      { key: "open", label: "Button: open the app", required: true, max: 40, default: "Open the app" },
    ]),
  ],
});

export const approvalTexts = defineMessages({
  id: "messages.teams.approvals",
  title: "Microsoft Teams: approvals",
  description: "What Teams shows when an approval card arrives, is a reminder or is decided; a card whose approval closed or is no longer in the app; refusals; the list a person gets when they say approvals; and the email an approver gets when Teams cannot reach anyone who may decide.",
  fields: [
    ...templates({ kicker: KICKER, title: TITLE }, [
      { key: "summary", label: "Notification: an approval", help: "What Teams shows in the activity feed and the chat list", required: true, max: 300, default: "{{kicker}}: {{title}}" },
      { key: "reminderSummary", label: "Notification: a reminder", required: true, max: 300, default: "Reminder · {{kicker}}: {{title}}" },
    ]),
    ...templates({ outcome: ["How it ended: Approved, Rejected, Cancelled (the approval card's words) or Closed", "Approved"], title: TITLE }, [
      { key: "updatedSummary", label: "Notification: decided or closed", help: "When every copy of the card shows the outcome", required: true, max: 300, default: "{{outcome}}: {{title}}" },
    ]),
    ...templates({ waited: ["How long it has waited, in words", "30 minutes"] }, [
      { key: "reminderNotice", label: "Reminder: at the top of the card", required: true, max: 300, default: "Reminder: still waiting for a decision after {{waited}}" },
    ]),
    ...templates({}, [
      { key: "kicker", label: "Above the title, when the card has none", required: true, max: 60, default: "Approval" },
      { key: "closed", label: "Closed", help: "Its status when it closed without a decision", required: true, max: 60, default: "Closed" },
      { key: "closedText", label: "Closed: text", required: true, max: 300, default: "No longer waiting." },
      { key: "goneNote", label: "No longer in the app", help: "On every copy of a card whose approval the app no longer has", required: true, max: 300, default: "No longer in the app: it was decided or closed elsewhere" },
      { key: "goneTitle", label: "No longer in the app: title", help: "When someone opens such a card, or presses one of its buttons", required: true, max: 200, default: "This approval is no longer in the app" },
      { key: "goneText", label: "No longer in the app: text", help: "When someone opens the card", required: true, max: 300, default: "It was decided or closed elsewhere." },
      { key: "goneUnchanged", label: "No longer in the app: after a button", help: "When someone presses Approve or Reject on it", required: true, max: 300, default: "It was decided or closed elsewhere. Nothing was changed." },
      { key: "alreadyDecided", label: "Already decided", help: "When someone presses a button on a card that was decided elsewhere", required: true, max: 300, default: "Already decided: nothing changed." },
      { key: "doneTitle", label: "Decided: title", help: "When the approval went away as it was decided", required: true, max: 120, default: "Done" },
      { key: "doneText", label: "Decided: text", required: true, max: 300, default: "Your decision was recorded." },
    ]),
    ...templates({ verb: ["approve or reject", "approve"], reason: ["Why Access management refused", "Hamad Al-Kuwari can approve up to QAR 5,000; this one is QAR 6,000."] }, [
      { key: "refused", label: "Refused", help: "When someone presses a button their role does not allow", required: true, max: 300, default: "You can't {{verb}} this one: {{reason}}" },
    ]),
    ...templates({ count: COUNT }, [
      { key: "listKicker", label: "Approvals list: above the title", required: true, max: 60, default: "Approvals" },
      { key: "listTitle", label: "Approvals list: title", required: true, max: 200, default: "{{count}} waiting for you" },
      { key: "listNone", label: "Approvals list: nothing waits", help: "Its title and its notification", required: true, max: 200, default: "Nothing waits for you" },
      { key: "listMore", label: "Approvals list: more for others", help: "Waiting for someone with a higher approval limit", required: true, max: 200, default: "{{count}} more need someone with a higher approval limit" },
      { key: "listMine", label: "Approvals list: figure, theirs", required: true, max: 60, default: "Waiting for you" },
      { key: "listAll", label: "Approvals list: figure, in total", required: true, max: 60, default: "Waiting in total" },
      { key: "listSection", label: "Approvals list: the list's heading", required: true, max: 60, default: "Waiting" },
      { key: "listEmpty", label: "Approvals list: empty", required: true, max: 200, default: "Nothing is waiting for approval" },
      { key: "listHere", label: "Approvals list: in their own chat", required: true, max: 300, default: "Each one is in this chat as its own card: approve or reject it there." },
      { key: "listElsewhere", label: "Approvals list: elsewhere", help: "Asked in a team or a group chat", required: true, max: 300, default: "Open your own chat with the app to decide them." },
      { key: "listSummaryOne", label: "Approvals list: notification, one", required: true, max: 200, default: "{{count}} approval waiting for you" },
      { key: "listSummary", label: "Approvals list: notification", required: true, max: 200, default: "{{count}} approvals waiting for you" },
      { key: "notApprover", label: "Not an approver: title", required: true, max: 200, default: "Approvals are for approvers" },
      { key: "notApproverSummary", label: "Not an approver: notification", required: true, max: 200, default: "Not permitted: approvals" },
      { key: "open", label: "Button: open the app", required: true, max: 40, default: "Open the app" },
    ]),
    ...templates({ firstName: ["The approver's first name", "Mariam"], kicker: KICKER, title: TITLE, product: PRODUCT, link: ["The link that opens it in the app", "https://console.example/?mission=WF-1A2B3C"] }, [
      { key: "emailSubject", label: "Email instead: subject", help: "When nobody who may decide can be reached in Teams (Admin › Microsoft Teams)", required: true, max: 300, default: "Waiting for your approval: {{title}}" },
      { key: "emailHeading", label: "Email instead: heading", required: true, max: 200, default: "{{kicker}}" },
      { key: "emailIntro", label: "Email instead: opening line", required: true, default: "{{firstName}}, this waits for your decision. Microsoft Teams could not reach you, so it comes by email." },
      { key: "emailAction", label: "Email instead: how to decide", required: true, default: "Open it in {{product}} to approve or reject it: {{link}}" },
    ]),
  ],
});

export const commandWords = defineMessages({
  id: "messages.teams.commands",
  title: "Microsoft Teams: commands and refusals",
  description: "The answers to the commands people type (status, missions, value, a question), what Teams says when someone's role does not allow something, the assistant's answer card and assigning a job to an AI agent.",
  fields: [
    ...templates({}, [
      { key: "notPermitted", label: "A refusal: above the title", help: "On every card that says someone's role does not allow it", required: true, max: 60, default: "Not permitted" },
      { key: "accessManagement", label: "A refusal: its source", help: "On the right of a refusal", required: true, max: 60, default: "Access management" },
      { key: "theOperation", label: "What they can't see: the status", required: true, max: 120, default: "the operation" },
      { key: "theMissions", label: "What they can't see: the missions", required: true, max: 120, default: "missions" },
      { key: "theFinance", label: "What they can't see: the value", required: true, max: 120, default: "finance figures" },
      { key: "theAnswers", label: "What they can't see: answers", required: true, max: 120, default: "answers about the operation" },
      { key: "statusSummary", label: "Notification: status", required: true, max: 120, default: "Status right now" },
      { key: "missionsSummary", label: "Notification: missions", required: true, max: 120, default: "Missions" },
      { key: "valueSummary", label: "Notification: value", required: true, max: 120, default: "Value today" },
      { key: "openApp", label: "Button: open the app", required: true, max: 40, default: "Open the app" },
    ]),
    ...templates({ what: ["What they can't see (the words above)", "finance figures"] }, [
      { key: "cantSee", label: "A refusal: title", required: true, max: 200, default: "You can't see {{what}} here" },
      { key: "refusedSummary", label: "A refusal: notification", required: true, max: 200, default: "Not permitted: {{what}}" },
    ]),
    ...templates({ brand: ["The organisation's short name", "QNBN"], model: ["The AI model that answered", "gpt-5.4"], seconds: ["How long it took, in seconds", "3.2"], sources: ["How many sources it used, in words", "4 sources"] }, [
      { key: "answerFooter", label: "An answer: footer", required: true, max: 300, default: "Ask {{brand}} · {{model}} · {{seconds}} s · {{sources}} · read-only" },
    ]),
    ...templates({}, [
      { key: "assignKicker", label: "Assign a job: above the title", required: true, max: 60, default: "Assign a job" },
      { key: "assignWho", label: "Assign a job: which agent", required: true, max: 200, default: "Which agent?" },
      { key: "assignHow", label: "Assign a job: how", required: true, max: 400, default: "Write: assign <agent> <what to do>, for example “assign Yousef the air conditioning in room 2105 is blowing warm air”." },
      { key: "assignRefusedSummary", label: "Assign a job: refused, notification", required: true, max: 200, default: "Not permitted: assign a job" },
      { key: "assignNoJobHow", label: "Assign a job: no job for it", help: "When the AI found no job that fits", required: true, max: 300, default: "Try the app's Assign a job page for the full list." },
      { key: "assignUnreadable", label: "Assign a job: the AI could not read it", required: true, max: 300, default: "The AI could not read the instruction: use Assign a job in the app." },
      { key: "assignedKicker", label: "Job assigned: above the title", required: true, max: 60, default: "Job assigned" },
      { key: "assignedStatus", label: "Job assigned: status", required: true, max: 60, default: "Started" },
      { key: "factMission", label: "Job assigned: the mission", required: true, max: 60, default: "Mission" },
      { key: "factAssignedBy", label: "Job assigned: who assigned it", required: true, max: 60, default: "Assigned by" },
      { key: "factPriority", label: "Job assigned: priority", required: true, max: 60, default: "Priority" },
      { key: "factWords", label: "Job assigned: their words", required: true, max: 60, default: "Your words" },
      { key: "openMission", label: "Button: open the mission", required: true, max: 40, default: "Open the mission" },
      { key: "assignFailed", label: "The job could not start", help: "Its title and its notification", required: true, max: 200, default: "The job could not start" },
      { key: "jobRules", label: "The job could not start: its source", help: "When the agent's job rules refused it", required: true, max: 60, default: "Job rules" },
    ]),
    ...templates({ agent: AGENT }, [
      { key: "assignWhat", label: "Assign a job: what to do", required: true, max: 200, default: "What should {{agent}} do?" },
      { key: "assignWhatHow", label: "Assign a job: what to do, how", required: true, max: 300, default: "Write: assign {{agent}} <what to do>." },
      { key: "assignRefused", label: "Assign a job: refused", required: true, max: 200, default: "You can't give {{agent}} work" },
      { key: "assignNoJob", label: "Assign a job: no job for it, title", required: true, max: 200, default: "{{agent}} has no job for that" },
    ]),
    ...templates({ agent: AGENT, status: ["Where the mission stands", "Calling the partner"] }, [{ key: "assignedText", label: "Job assigned: text", required: true, max: 300, default: "{{agent}} leads it now: {{status}}." }]),
    ...templates({ title: ["The mission's title", "Guest request for room 2105"] }, [{ key: "assignedSummary", label: "Job assigned: notification", required: true, max: 200, default: "Assigned: {{title}}" }]),
  ],
});

export const agentWords = defineMessages({
  id: "messages.teams.agents",
  title: "Microsoft Teams: the AI agents in chats",
  description: "The cards around a chat with the AI agents in Teams: who's on duty, back to the assistant, the buttons that hand a chat to an agent, and what an agent that doesn't chat in Teams says (Admin › Microsoft Teams). The agents' own words are in Admin › Messages › Chat.",
  fields: [
    ...templates({ onDuty: ["How many are on duty", "5"], agents: ["How many AI agents there are", "7"] }, [{ key: "rosterSummary", label: "Who's on duty: notification", required: true, max: 200, default: "Who's on duty: {{onDuty}} of {{agents}} AI agents" }]),
    ...templates({}, [
      { key: "backKicker", label: "Back to the assistant: above the title", required: true, max: 60, default: "Assistant" },
      { key: "backTitle", label: "Back to the assistant", help: "Its title and its notification", required: true, max: 200, default: "Back to the assistant" },
      { key: "kicker", label: "Above the title", help: "On the cards below", required: true, max: 60, default: "AI agents" },
      { key: "goneTitle", label: "An agent that is no longer here", required: true, max: 200, default: "That agent is no longer here" },
      { key: "goneText", label: "An agent that is no longer here: text", required: true, max: 300, default: "Ask “who's on duty?” to see the agents." },
      { key: "refused", label: "Not permitted to talk to the agents", required: true, max: 200, default: "You can't talk to the AI agents here" },
      { key: "onIt", label: "On it", help: "After a button that asks for the change an agent offered", required: true, max: 120, default: "On it" },
      { key: "offTitle", label: "The agents don't chat in Teams", help: "While the AI agents are off in Teams (Admin › Microsoft Teams)", required: true, max: 200, default: "The AI agents don't chat in Teams here" },
      { key: "offText", label: "The agents don't chat in Teams: text", required: true, max: 300, default: "Ask me anything instead: the assistant answers, with its sources." },
      { key: "openMission", label: "Button: open the mission", required: true, max: 40, default: "Open the mission" },
    ]),
    ...templates({ agent: AGENT }, [
      { key: "onItAgent", label: "An agent is on it", help: "After a button that hands the chat to an agent", required: true, max: 120, default: "{{agent}} is on it" },
      { key: "unavailableTitle", label: "An agent that doesn't chat in Teams", help: "An agent not chosen in Admin › Microsoft Teams", required: true, max: 200, default: "{{agent}} doesn't chat in Teams here" },
      { key: "unavailableText", label: "An agent that doesn't chat in Teams: text", required: true, max: 300, default: "Ask me anything instead, or ask “who's on duty?” to see who you can talk to." },
    ]),
    ...templates({ name: FULL_NAME, agent: AGENT }, [
      { key: "chose", label: "What they chose: an agent", required: true, max: 200, default: "{{name}} chose {{agent}}" },
      { key: "askedChange", label: "What they chose: the change offered", required: true, max: 200, default: "{{name}} asked for the change offered here" },
    ]),
    ...templates({ note: ["What they chose (the line above)", "Mariam Al-Sulaiti chose Layla"] }, [{ key: "follows", label: "The answer follows", required: true, max: 300, default: "{{note}}: the answer follows in this chat." }]),
  ],
});

const RATE = {
  who: ["Who decided, by their first name", "Mariam"],
  by: ["Who decided, their full name", "Mariam Al-Sulaiti"],
  where: ["Where they decided, with its space: “ in Teams”, “ in the app”, or nothing", " in Teams"],
  said: ["Their comment, in brackets with its space, or nothing", " (“Fine”)"],
  rate: ["The rate asked for", "QAR 1,150"],
  was: ["The rate before", "QAR 1,000"],
  agent: AGENT,
};

export const rateWords = defineMessages({
  id: "messages.teams.rates",
  title: "Microsoft Teams: a rate change's outcome",
  description: "What an AI agent tells the person who asked it in Teams for a room rate change, once the approver decided: done (and emailed), or not (with what it can still do).",
  fields: [
    ...templates({}, [
      { key: "inTeams", label: "Where they decided: Teams", required: true, max: 60, default: "in Teams" },
      { key: "inApp", label: "Where they decided: the app", required: true, max: 60, default: "in the app" },
      { key: "approverWho", label: "The approver, when unknown", help: "Starting a sentence", required: true, max: 60, default: "The approver" },
      { key: "approverBy", label: "The approver, when unknown: after “by”", required: true, max: 60, default: "the approver" },
      { key: "toldGuest", label: "Done: the guest was told", help: "For a booking's rate", required: true, max: 120, default: "and let the guest know" },
      { key: "askAgain", label: "Rejected: no change offered", required: true, max: 300, default: "We can ask again with a different rate." },
      { key: "factRoomType", label: "Fact: room type", required: true, max: 60, default: "Room type" },
      { key: "factBooking", label: "Fact: booking", required: true, max: 60, default: "Booking" },
      { key: "factNights", label: "Fact: nights", required: true, max: 60, default: "Nights" },
      { key: "factRate", label: "Fact: rate", required: true, max: 60, default: "Rate" },
      { key: "factApprovedBy", label: "Fact: approved by", required: true, max: 60, default: "Approved by" },
      { key: "factConfirmation", label: "Fact: confirmation", required: true, max: 60, default: "Confirmation" },
      { key: "factMission", label: "Fact: mission", required: true, max: 60, default: "Mission" },
      { key: "factAsked", label: "Fact: asked", required: true, max: 60, default: "Asked" },
      { key: "factDecision", label: "Fact: decision", required: true, max: 60, default: "Decision" },
      { key: "factStays", label: "Fact: stays at", required: true, max: 60, default: "Stays at" },
    ]),
    ...templates({ guest: ["The guest's name", "Mr. Kenji Tanaka"], ref: ["The booking's reference", "BK-24117"], roomType: ["The room type", "Deluxe King"], nights: ["The nights, in words", "tonight"], rate: RATE.rate }, [
      { key: "changeBooking", label: "Done: a booking's rate", required: true, max: 300, default: "{{guest}}'s booking {{ref}} is now **{{rate}}** a night" },
      { key: "changeRoom", label: "Done: a room type's rate", required: true, max: 300, default: "**{{roomType}}** {{nights}} is now **{{rate}}** per night" },
      { key: "subjectBooking", label: "What changed: a booking", help: "In the notifications and when it was rejected", required: true, max: 200, default: "{{guest}}'s rate on {{ref}}" },
      { key: "subjectRoom", label: "What changed: a room type", required: true, max: 200, default: "the {{roomType}} rate {{nights}}" },
    ]),
    ...templates({ names: ["Who is in copy", "Khalid and Sara"] }, [
      { key: "copied", label: "Done: who is in copy", required: true, max: 200, default: "with {{names}} in copy" },
      { key: "copyTo", label: "Fact: the confirmation's copy", required: true, max: 200, default: "copy to {{names}}" },
    ]),
    ...templates({ name: FULL_NAME, copy: ["Who got a copy, with its comma, or nothing", ", copy to Khalid Al-Sada"] }, [{ key: "emailedTo", label: "Fact: the confirmation", required: true, max: 300, default: "Emailed to {{name}}{{copy}}" }]),
    ...templates({ ...RATE, change: ["What changed (the words above)", "**Deluxe King** tonight is now **QAR 1,150** per night"], copy: ["Who is in copy, with its comma, or nothing", ", with Khalid in copy"], guest: ["That the guest was told, with its comma, or nothing", ", and let the guest know"] }, [
      { key: "doneText", label: "Done", required: true, max: 800, default: "Done: {{who}} approved it{{where}}{{said}}. {{change}} (was {{was}}). I've emailed you the confirmation{{copy}}{{guest}}." },
    ]),
    ...templates({ by: RATE.by, where: RATE.where }, [
      { key: "doneStatus", label: "Done: status", required: true, max: 200, default: "Rate changed · approved by {{by}}{{where}}" },
      { key: "rejectedStatus", label: "Rejected: status", required: true, max: 200, default: "Rejected by {{by}}{{where}}" },
    ]),
    ...templates({ by: RATE.by }, [{ key: "rejectedBy", label: "Fact: rejected by", required: true, max: 200, default: "Rejected by {{by}}" }]),
    ...templates({ agent: AGENT, subject: ["What changed", "the Deluxe King rate tonight"], rate: RATE.rate }, [{ key: "doneSummary", label: "Done: notification", required: true, max: 300, default: "{{agent}}: done, {{subject}} is now {{rate}}" }]),
    ...templates({ ...RATE, subject: ["What changed", "the Deluxe King rate tonight"], current: ["The rate it stays at", "QAR 1,000"], then: ["What the agent can still do, with its space", " We can ask again with a different rate."] }, [
      { key: "rejectedText", label: "Rejected", required: true, max: 800, default: "{{who}} didn't approve {{rate}}{{where}}{{said}}, so {{subject}} stays at **{{current}}**.{{then}}" },
    ]),
    ...templates({ alt: ["The rate the agent can still change it to", "QAR 1,100"], limit: ["The agent's own limit, in percent", "10"], who: RATE.who }, [
      { key: "offer", label: "Rejected: the change offered", required: true, max: 400, default: "I can still go to **{{alt}}** myself, within my {{limit}}% limit, or ask {{who}} again with a smaller change." },
    ]),
    ...templates({ rate: ["The rate offered", "QAR 1,100"] }, [{ key: "changeTo", label: "Button: the change offered", required: true, max: 60, default: "Change it to {{rate}}" }]),
    ...templates({ agent: AGENT, who: RATE.who, rate: RATE.rate }, [{ key: "rejectedSummary", label: "Rejected: notification", required: true, max: 300, default: "{{agent}}: {{who}} rejected {{rate}}" }]),
  ],
});

export const testWords = defineMessages({
  id: "messages.teams.test",
  title: "Microsoft Teams: the test message",
  description: "The card that shows Microsoft Teams is connected: to everyone with the app (Platform › Microsoft Teams), or to a Global Administrator who asks for one (Admin › Microsoft Teams).",
  fields: [
    ...templates({}, [
      { key: "kicker", label: "Above the title", required: true, max: 60, default: "Test message" },
      { key: "title", label: "Title", help: "Also its notification", required: true, max: 200, default: "Microsoft Teams is connected" },
      { key: "status", label: "Status", required: true, max: 60, default: "Connected" },
      { key: "line", label: "What it says", required: true, max: 300, default: "Approvals, alerts and the AI workforce's answers arrive here." },
      { key: "factBy", label: "Fact: sent by", required: true, max: 60, default: "Sent by" },
      { key: "factBot", label: "Fact: the bot", required: true, max: 60, default: "Bot" },
      { key: "factIdentity", label: "Fact: identity", required: true, max: 60, default: "Identity" },
      { key: "factPeople", label: "Fact: people with the app", required: true, max: 60, default: "People with the app" },
      { key: "factTeams", label: "Fact: teams with the app", required: true, max: 60, default: "Teams with the app" },
      { key: "identityManaged", label: "Identity: the app's managed identity", required: true, max: 200, default: "The app's managed identity: no password or secret" },
      { key: "identityRegistration", label: "Identity: an app registration", required: true, max: 200, default: "A single-tenant app registration: its secret is kept in Key Vault" },
      { key: "open", label: "Button: open the app", required: true, max: 40, default: "Open the app" },
    ]),
    ...templates({ product: PRODUCT, clock: ["The time it was sent", "14:05"] }, [{ key: "subtitle", label: "Under the title", max: 200, default: "Sent from {{product}} at {{clock}}" }]),
    ...templates({ bot: ["The Azure Bot's name", "bot-qnbn-workforce"] }, [{ key: "botValue", label: "Fact: the bot's value", required: true, max: 200, default: "{{bot}} · Azure Bot Service" }]),
  ],
});
