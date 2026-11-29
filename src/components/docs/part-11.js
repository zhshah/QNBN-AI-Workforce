// Documentation, V8: the AI control center. Everything about the platform's use of AI in one Admin area: the models
// and AI services with a test for each, which part of the app uses which model and how (on or off, limits, reasoning
// effort or temperature, daily caps, essential parts), the tokens and money every part, model, agent and person uses,
// the budget and its alerts, the prices, the Voice Live tuning, a playground, an advisor and the governance controls.
import { cards, flow, go, note, p, steps, table, ul } from "./blocks.js";

export const V8 = {
  id: "v8",
  title: "What's new in V8: the AI control center",
  intro: "V8 puts the platform's use of AI in the hands of the organisation's administrators. Every AI call is counted for the part of the app that made it, with its model, tokens, cost and time; each part has its own model and limits; a budget, prices and alerts keep spending in view; and a playground, an advisor and the governance controls help use AI well. All in Admin › AI control center, without code.",
  sections: [
    {
      id: "v8-overview",
      title: "The AI control center at a glance",
      summary: "One Admin area for the models, the parts of the app that use them, usage and cost, budget, prices, voice, the playground, the advisor and governance.",
      blocks: [
        cards([
          ["Overview", "This month's AI spend against the budget and where it is heading, today's tokens and calls, latency, Voice Live minutes, the AI services' health, the models' headroom and what needs a look.", "AI control center › Overview"],
          ["Usage & cost", "Tokens and money by part of the app, model, agent, person or channel, for any period up to twelve months, with the trend, a CSV and what Azure actually billed.", "AI control center › Usage & cost"],
          ["Workloads", "Each part of the app that uses AI: on or off, its model and a fallback, the output limit, reasoning effort or temperature, a daily token cap, and whether it is essential.", "AI control center › Workloads"],
          ["Models", "The default text model, the embeddings model, Azure AI Search, Document Intelligence and more deployments, each tested with the app's identity; what Azure has deployed, with capacity and content filters.", "AI control center › Models"],
          ["Budget & alerts", "A monthly budget, who is told as it is used, and what happens when it is spent: tell only, an economy model, or pause the parts that aren't essential.", "AI control center › Budget & alerts"],
          ["Playground and advisor", "Try a prompt on several models side by side (answer, time, cost), and see the savings and risks the figures show, with ideas from the AI.", "AI control center › Playground · Advisor"],
        ]),
        flow([
          ["An AI call", "from a part of the app"],
          ["Its policy", "on, model, limits"],
          ["Metered", "tokens, cost, time"],
          ["Budget and caps", "alerts, economy, pause"],
          ["Advisor", "savings and risks"],
        ]),
        go([["admin", "area:ai-control-center", "Open the AI control center"]]),
        note("key", "Global Administrators only, like every setting. The meter keeps figures, never a prompt or an answer.", "Who and what"),
      ],
    },
    {
      id: "v8-workloads",
      title: "Workloads: each part of the app's AI, set in the app",
      summary: "On or off, the model, limits, reasoning effort or temperature, caps and essential parts.",
      blocks: [
        p("Every AI call is counted for the **part of the app** that made it, found from the module that asked: Ask, the AI Orchestrator, agent jobs, designed processes, the Designer's AI, WhatsApp and SMS replies, email reading, the Decision Room, Ask your data, the operations reports, call notes, the knowledge search, the Voice Live conversations and more. Each part has a policy:"),
        table(
          ["Setting", "What it does"],
          [
            ["AI on", "Off: the part does without AI and says why (the person sees “AI is switched off for … by an administrator”)"],
            ["Model", "The default text model, or another deployment added in Models (a smaller, faster or stronger one)"],
            ["When its model is busy or failing", "A fallback model, used when the part's own is throttled, failing or doesn't answer in time"],
            ["Output token limit", "The most one answer may use (a reasoning model's thinking included); 0 keeps what each feature asks for"],
            ["Reasoning effort · Temperature", "Reasoning effort for reasoning models (GPT-5 family, o-series), temperature for standard ones; a parameter a deployment refuses is left out from then on, and shown"],
            ["Tokens a day", "A daily cap: beyond it the part waits until tomorrow"],
            ["Essential", "Keeps working when AI is paused for everything else or the budget is spent (WhatsApp and SMS replies, email reading, phone calls, the agents' calls to people, escalations included, and the knowledge search are essential by default)"],
          ],
        ),
        note("tip", "A part that often runs out of room (answers cut short) shows it in its row and in the advisor: raise its output limit.", "Cut short"),
        go([["admin", "area:ai-control-center", "Open the AI control center"]]),
      ],
    },
    {
      id: "v8-usage",
      title: "Usage, cost and the AI calls",
      summary: "What every part, model, agent and person used, what it cost, and what Azure billed.",
      blocks: [
        ul([
          "**Metered for every call**: the part of the app, the model, input tokens (and how many Azure served from its cache), output and reasoning tokens, audio tokens and minutes for Voice Live, the estimated cost from the prices, the time it took, how it ended (answered, cut short, refused by the content filter, throttled, failed, refused by a policy) and who and what it worked for: the agent, the person signed in and the mission.",
          "**Usage & cost**: any period from today to twelve months, by part, model, agent, person or channel, with the trend and the share of each; download it as CSV.",
          "**What Azure billed**: the month so far for the AI resources from Azure Cost Management, beside the estimate (Azure's figures lag some hours).",
          "**AI calls**: the latest calls one by one, filtered by part, status, model or agent, with their details and a link to their mission.",
        ]),
        note("info", "The meter never keeps a prompt or an answer. Counting per person can be switched off (Governance), and the latest calls list can be shortened or switched off.", "Privacy"),
      ],
    },
    {
      id: "v8-models",
      title: "Models and AI services",
      summary: "The default models and services, more deployments, tests, and what Azure has deployed.",
      blocks: [
        ul([
          "The **default text model**, the **embeddings model**, **Azure AI Search** and **Document Intelligence** (formerly Admin › AI services) are here, each with its check; the embeddings model and the search index apply when the app restarts.",
          "**More models**: other Azure OpenAI deployments, on the same resource or another, for the parts that should use them. **Test** asks each for a one-word answer with the app's own identity and shows the time and the model's version.",
          "**Deployed in Azure**: the AI resources the app's identity can read, their deployments, model versions, capacity (thousands of tokens a minute) and content filter policy; add one to the models in a click.",
          "Each deployment's **headroom**: the tokens and requests left in its rate limit, from Azure's last answer.",
        ]),
      ],
    },
    {
      id: "v8-budget",
      title: "Budget, prices and alerts",
      summary: "Keep spending in view and decide what happens when the budget is spent.",
      blocks: [
        steps([
          ["Prices", "Each model's price per million tokens (input, cached input, output, audio): Azure's list prices to start with; Find in Azure's price list reads the official prices for a model and region; set the organisation's own (an Enterprise Agreement's)."],
          ["Budget", "The month's budget, the thresholds that tell people (50%, 80%, 100%…) and a daily token cap for everything together."],
          ["When it is spent", "Tell only; or the parts that aren't essential switch to an economy model; or they wait until next month. Essential parts always carry on."],
          ["Alerts", "Monitoring & alerts watches “AI spend and budget” and “AI limits and pauses” like any service: its rules alert people by email, Teams, SMS or WhatsApp. The events AI budget threshold and AI limit reached can start a designed process or reach another system by outbound webhook."],
        ]),
        go([
          ["admin", "area:ai-control-center", "Open the AI control center"],
          ["admin", "area:monitoring-alerts", "Open Monitoring & alerts"],
        ]),
      ],
    },
    {
      id: "v8-voice-playground-advisor",
      title: "Voice, the playground and the advisor",
      summary: "Tune how the agents talk, compare models before choosing, and find savings.",
      blocks: [
        table(
          ["Tab", "What it does"],
          [
            ["Voice", "Voice Live's model, transcription model and voice, and how the agents talk: the longest reply, liveliness, how the end of a turn is heard, filler words, noise suppression, echo cancellation and the longest calls; Test Voice Live opens and closes a session"],
            ["Playground", "One prompt on up to three models side by side: the answer, tokens, time and cost per call, and what it would cost a month"],
            ["Advisor", "Savings and risks found in the figures (answers cut short, throttling, errors, a cheaper model with an estimated saving, reasoning effort, cache use, prices missing, the budget), and ideas from the AI from the usage figures only"],
          ],
        ),
      ],
    },
    {
      id: "v8-governance",
      title: "Governance",
      summary: "Pause AI, what is kept, content safety and who changed what.",
      blocks: [
        ul([
          "**Pause AI** for every part that isn't essential in one switch, with a note people see.",
          "**What is kept**: figures only (never prompts or answers), the latest calls (on or off, how many) and usage per person (on or off).",
          "**Content safety**: each deployment's content filter policy, set on the Azure AI resource, and how many calls it refused.",
          "**Who changed what**: every change to these settings is in the audit trail.",
        ]),
        note("key", "The app's identity needs Cognitive Services OpenAI User on the AI resources. To list what Azure has deployed it needs Reader on their resource group, and to show what Azure billed, Cost Management Reader on that resource group; Azure's price list needs the deployment to reach prices.azure.com. Without them those cards say what to grant, and everything else works.", "Roles"),
      ],
    },
    {
      id: "v8-tutorial",
      title: "Tutorial: a smaller model for the reports, safely",
      summary: "Compare, assign, cap and watch, without code.",
      blocks: [
        steps([
          ["Add the model", "Models › Deployed in Azure: Add to Models on a smaller deployment (or add its endpoint and deployment yourself), then Test."],
          ["Compare", "Playground: paste a typical report request, choose the default model and the smaller one, Run: the answers, times and costs side by side."],
          ["Assign it", "Workloads › Operations reports and briefs: choose the smaller model, keep the default as the fallback, set a daily token cap, Save."],
          ["Watch", "Usage & cost by model this month; Advisor shows the saving and anything to adjust; Budget & alerts tells the team at 80%."],
        ]),
        go([["admin", "area:ai-control-center", "Open the AI control center"]]),
      ],
    },
  ],
};
