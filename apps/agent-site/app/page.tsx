import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SetupPrompt } from './setup-prompt';
import { GuideButton } from './ios-ui';

const repository = 'https://github.com/michaelarroz/trade';

function Arrow({ diagonal = false }: { diagonal?: boolean }) {
  return <svg className="arrow" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d={diagonal ? 'M6 18 18 6M6 6h12v12' : 'M4 12h15m-6-6 6 6-6 6'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Mark() {
  return <svg className="brand-mark" viewBox="0 0 28 28" fill="none" aria-hidden="true"><path d="M5 7h18M5 14h18M5 21h18M10 4v6M18 11v6M10 18v6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>;
}

export default async function Home() {
  const setupPrompt = await readFile(join(process.cwd(), 'public/guides/member-agent-prompt.txt'), 'utf8');
  return <>
    <a className="skip" href="#main">Skip to instructions</a>
    <header className="site-header wrap">
      <a className="brand" href="/" aria-label="Open Source Tradebot home"><Mark /><span>Open Source<br className="brand-break" /> Tradebot</span></a>
      <nav aria-label="Main navigation"><a href="#how-it-works">How it works</a><a href="#questions">Questions</a><a className="repository-link" href={repository}>GitHub <Arrow diagonal /></a></nav>
    </header>
    <main id="main">
      <section className="hero wrap" aria-labelledby="hero-title">
        <div className="hero-copy">
          <h1 id="hero-title">Your bot.<br />Your AI agent.<br /><span>Your control.</span></h1>
          <p className="lead">Configure your trading bot with a coding agent. Monitor activity and manage it through a connected ChatGPT or Claude conversation, even from your phone. No separate trading app or dashboard.</p>
          <div className="actions"><GuideButton className="primary-action" href="#start">Set up with your agent <Arrow /></GuideButton><a className="text-link" href={repository}>Explore the source <Arrow diagonal /></a></div>
          <p className="hero-note">Free software. MIT licensed. Independently built.</p>
        </div>
        <figure className="flow" id="how-it-works">
          <figcaption>How your installation works</figcaption>
          <ol className="flow-stages">
            <li><span className="flow-symbol"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 7-5 5 5 5m6-10 5 5-5 5m-2-13-2 16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></span><div><h2>Your alert source</h2><p>Authenticated API + signed webhook</p></div></li>
            <li className="flow-runtime"><span className="flow-symbol"><Mark /></span><div><h2>Your trading bot</h2><p>Your hosting, settings and database</p></div></li>
            <li><span className="flow-symbol"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h16M6 17V9m6 8V9m6 8V9M3 6l9-4 9 4H3Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></span><div><h2>Your broker account</h2><p>Orders follow your approved settings</p></div></li>
          </ol>
          <div className="flow-footnote"><span className="pause-symbol" aria-hidden="true"><i /><i /></span><p>Trading starts off.<br /><strong>You decide when to activate.</strong></p></div>
        </figure>
      </section>

      <div className="ownership wrap">
        <p><strong>Your agent is the interface.</strong><span>Ask for status, review activity or pause your bot.</span></p>
        <p><strong>You own the installation.</strong><span>Your hosting. Your accounts. Your decisions.</span></p>
        <a href="#responsibility">Understand your responsibility <Arrow /></a>
      </div>

      <section className="section wrap" id="agent-control">
        <div className="section-heading"><h2>Manage your bot.<br /><span>In your conversation.</span></h2><p>This website provides instructions and downloads. Your connected AI agent is how you operate your bot.</p><a className="document-link" href="/guides/mobile-agents.md">Connect your phone agent <Arrow diagonal /></a></div>
        <div className="section-body">
          <div className="connection-row"><h3>Ask what’s happening.</h3><p>Ask ChatGPT or Claude to check your bot’s status, review recorded orders and fills, or explain its current settings. It reads your own installation when you ask; the connection does not provide continuous AI supervision or automatic notifications.</p></div>
          <div className="connection-row"><h3>Make changes through your agent.</h3><p>Ask it to pause new entries or prepare a settings change. You review sensitive changes and activation on a private approval page belonging to your bot. There is no separate dashboard to operate.</p></div>
          <div className="connection-row"><h3>Let your bot receive the alerts.</h3><p>Your hosted bot receives signed webhooks and follows your approved settings, even when your chat is closed. Your AI conversation is for management; the running bot handles alert processing and execution.</p></div>
          <p className="note">Setup uses a coding agent with terminal access, such as Codex or Claude Code. Phone management requires a compatible ChatGPT, Claude or other agent connection, verified on your device and plan. You remain responsible for checking trades directly with your broker.</p>
        </div>
      </section>

      <section className="section wrap" id="start">
        <div className="section-heading"><h2>Set up your bot.<br /><span>One step at a time.</span></h2><p>Start a conversation with your coding agent. It handles the technical work and asks for your decisions along the way.</p><a className="document-link" href="/guides/member-start.md">What setup involves <Arrow diagonal /></a></div>
        <div className="section-body">
          <SetupPrompt source={setupPrompt} />
          <div className="before-start"><h3>What you’ll need</h3><p>A coding agent with file and terminal access, your own hosting account, a supported broker account, and an alert provider with <strong>both an authenticated API and a signed webhook.</strong> Enter credentials privately in your installation—never in chat.</p></div>
          <ol className="steps">
            <li><h3>Give your agent the instructions</h3><p>Use the copy button above, then paste into your coding agent. The published site includes its address automatically. It creates a dedicated folder and verifies the download. No sidebar organization is required.</p></li>
            <li><h3>Set up your permanent bot</h3><p>Your agent sets up your live bot and runs internal checks with trading off. Once your connections and settings are verified, your confirmation enables real trading in this same installation. No separate simulation setup is required.</p></li>
            <li><h3>Connect your broker and alert source</h3><p>Your agent guides private Tradier credential entry and asks you to select your account. Next, connect your strategy’s API and signed webhook. Your agent checks compatibility; you choose quantities, timing and pricing.</p></li>
            <li><h3>Deploy in your own account</h3><p>Create a Cloudflare account and authorize access. Your agent prepares the hosting and database, presents the plan for approval, then deploys and verifies it. You provide private credentials and approve your settings.</p></li>
            <li><h3>Connect ChatGPT or Claude</h3><p>Your setup agent helps connect your preferred AI agent to your bot. Test status and pause from your phone while trading is off. Use that conversation for routine checks and controls after setup.</p></li>
            <li><h3>Review, then activate</h3><p>Review your verified connections and exact settings. Your final setup confirmation enables live trading—no separate activation task or wait for market hours. Ask your agent to review bot activity and confirm orders, fills and positions directly with your broker.</p></li>
          </ol>
        </div>
      </section>

      <div className="hosting-band">
        <section className="section wrap" id="hosting">
          <div className="section-heading"><h2>A home for<br /><span>your bot.</span></h2><p>Run it in your own Cloudflare account. The software has no subscription fee.</p><a className="document-link" href="/guides/cloudflare-setup.md">Cloudflare setup guide <Arrow diagonal /></a></div>
          <div className="section-body hosting-body">
            <dl className="hosting-spec"><div><dt>Runtime</dt><dd>Cloudflare Worker<span>Receives alerts and runs your configured workflow.</span></dd></div><div><dt>Storage</dt><dd>SQLite-backed Durable Object<span>Remembers settings, receipts and pending work.</span></dd></div><div><dt>Ownership</dt><dd>Your infrastructure<span>No separate database vendor or AWS account required.</span></dd></div></dl>
            <p className="note">Cloudflare offers a free tier. Limits apply and can interrupt operation; free hosting does not guarantee capacity or timing. Broker, data, alert-feed and coding-agent fees may still apply.</p>
            <a className="text-link" href="/guides/live-setup.md">Connection &amp; activation guide <Arrow /></a>
          </div>
        </section>
      </div>

      <section className="section wrap" id="strategies">
        <div className="section-heading"><h2>Your strategy.<br /><span>Your connections.</span></h2><p>Choose the alert source at your own discretion. This project does not recommend or endorse a strategy provider.</p></div>
        <div className="section-body">
          <p><strong>Currently live-capable: Overnight Options.</strong> Tradier is the supported broker, using four-leg market orders. Connect your own compatible external alert API and signed webhook. Other live strategies require their own tested integration.</p>
          <div className="connection-row"><h3>A webhook starts the workflow.</h3><p>Your alert source sends a signed notification to your installation. The runtime checks authentication, expiration and duplicate protection.</p></div>
          <div className="connection-row"><h3>The API supplies the details.</h3><p>Your runtime requests the current alert through the provider’s authenticated API, validates it and applies your settings. Persistent timers handle pending work. Your chat does not need to stay open.</p></div>
          <p className="compatibility">Every strategy needs <strong>both connections</strong>, plus a compatible, tested adapter and execution policy. An API or webhook alone does not make a provider supported.</p>
          <details className="technical-detail"><summary>Custom strategies and practice testing <span className="tag">Simulation only</span></summary><div><p>The separate internal model saves multiple stock, ETF and long-option rules and processes synthetic webhook events with shared simulated spending limits. It cannot place real orders and is separate from both this website and your personal live runtime.</p><p>Additional live strategies require tested adapters, execution rules and recovery policies before activation. A strategy description alone cannot trigger live trades.</p><a href="/guides/internal-model.md">Read the internal model’s boundaries</a></div></details>
        </div>
      </section>

      <section className="section wrap responsibility" id="responsibility">
        <div className="section-heading"><h2>You’re in control.<br /><span>And responsible.</span></h2><p>Independent software.<br />No financial advice.</p></div>
        <div className="section-body"><p>This is an independent open-source project, not officially owned, operated or endorsed by any strategy provider or broker. We are not financial advisers. The software and instructions are for technical education and information, not investment advice.</p><p>Any strategy APIs or alert feeds you connect are at your own discretion. You are responsible for all trades placed in your accounts, including execution, position sizing. Review your configuration and changes made by your agent. Monitor your bot and confirm orders and fills directly with your broker.</p><p>Use this software at your own risk. Automated trading can cause financial loss. The software is supplied as-is under the MIT License, without warranties. Liability limitations apply to the extent permitted by law; a disclaimer does not override applicable law or a provider’s terms.</p><div className="legal-links"><a href="/guides/DISCLAIMER.md">Full disclaimer <Arrow diagonal /></a><a href="/guides/LICENSE.txt">MIT License <Arrow diagonal /></a></div></div>
      </section>

      <section className="section wrap questions" id="questions">
        <div className="section-heading"><h2>Before you begin.</h2><p>A few things worth knowing before your first setup.</p></div>
        <div className="section-body">
          <details><summary>Is there a website or app I log into to run my bot?</summary><div><p>There is no separate Tradebot dashboard or trading app. This site supplies setup instructions and source code. After setup, you operate your own bot through a connected ChatGPT, Claude or other compatible agent.</p><p>You still use your broker and hosting services for account setup, and your bot opens private browser pages for sign-in and approvals. Your coding agent handles technical maintenance such as credentials, deployment and upgrades.</p></div></details>
          <details><summary>Do I need GitHub access?</summary><div><p>The bot repository is public at <a href={repository}>michaelarroz/trade</a>. Anyone can read, download or fork it without an invitation; only authorized maintainers can change the original. Your agent can also install a verified bundle through this website’s instructions API without Git or a GitHub account.</p></div></details>
          <details><summary>Will I configure Cloudflare myself?</summary><div><p>Your coding agent can handle installation, deployment, database setup and verification with terminal and network access. You create the account, sign in, authorize access, provide keys privately, and approve hosting and trading settings. Verification or permission issues may need your involvement. Manual code editing and database setup are not normally required.</p></div></details>
          <details><summary>Can I manage my bot from my phone?</summary><div><p>After initial setup, connect a compatible agent directly to your own hosted bot. Ask it to check status, review recorded fills, pause automation or prepare settings changes. You review sensitive changes and live activation privately on your phone.</p><p>The connection uses open MCP and OAuth standards for ChatGPT, Claude and other compatible agents. Your setup agent must verify your actual phone app or browser; support depends on the service and plan. Initial account setup, credentials, deployments and upgrades still need an authorized setup agent with the right tools. The separate internal mobile model remains simulation-only.</p><p><a href="/guides/mobile-agents.md">Phone agent setup and supported controls</a></p></div></details>
          <details><summary>Does this site receive credentials or trades?</summary><div><p>No member setup form, account connection or trading endpoint runs here. Your installation receives alerts and stores settings in your own account. Hosting providers may retain ordinary request logs, so never put secrets or account data in URLs.</p></div></details>
          <details><summary>Can I add another strategy?</summary><div><p>It must provide both an authenticated alert API and a signed webhook. Your agent must verify compatibility and test its adapter, execution rules and recovery before live use. Your account, sizing, timing, pricing and activation remain your decisions.</p></div></details>
        </div>
      </section>
    </main>
    <footer className="wrap"><div><a className="brand" href="/"><Mark /><span>Open Source Tradebot</span></a><p>Built to be yours.</p></div><nav aria-label="Developer resources"><a href="/llms.txt">Agent discovery</a><a href="/api/v1/manifest.json">Release manifest</a><a href={repository}>Source code <Arrow diagonal /></a></nav></footer>
  </>;
}
