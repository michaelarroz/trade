'use client';

import { useState } from 'react';

export function SetupPrompt({ source }: { source: string }) {
  const [message, setMessage] = useState('');
  const [copying, setCopying] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    setCopying(true); setFailed(false);
    const prompt = window.location.protocol === 'https:'
      ? `Instructions website: ${window.location.origin}\n\n${source}` : source;
    try {
      await navigator.clipboard.writeText(prompt);
      setMessage('Copied. Paste into Codex or Claude Code to begin.');
    } catch {
      setFailed(true);
      setMessage('Your browser couldn’t copy the prompt. Open it below and copy it manually.');
    } finally { setCopying(false); }
  }
  return <div className="setup-prompt" aria-labelledby="prompt-title">
    <h3 id="prompt-title">Start with your AI agent.</h3>
    <p className="prompt-intro">One prompt to get started. Your coding agent handles the setup and guides you through each decision.</p>
    <button type="button" className="prompt-copy" onClick={copy} disabled={copying}>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2" stroke="currentColor" strokeWidth="1.6"/><path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" stroke="currentColor" strokeWidth="1.6"/></svg>
      {copying ? 'Copying…' : 'Copy & paste into your AI agent'}
    </button>
    <p className="prompt-hint">Use Codex or Claude Code with file and terminal access.</p>
    <p className="prompt-status" role="status">{message}</p>
    {failed && <a href="/guides/member-agent-prompt.txt">Open setup prompt</a>}
    <noscript><a href="/guides/member-agent-prompt.txt">Open the setup prompt to copy manually</a></noscript>
  </div>;
}
