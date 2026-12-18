import { useEffect, useRef, useState } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { Chip } from "../Chip";
import { type ChatMessage, type ToolTrace, postCopilotChat } from "../api";
import { L } from "../labels";
import { useAsOf } from "../AsOfContext";
import "./Copilot.css";

const CHIP_RE = /\[((?:C|T|P)_[A-Za-z0-9_]+|(?:CMP|LOT|OFF|PDR|COL|REP)-[A-Za-z0-9-]+)\]/g;

const CHIP_KIND: Record<string, string> = {
  C_: "customer_id",
  T_: "invoice_no",
  P_: "product_id",
  "CMP-": "complaint_id",
  "LOT-": "lot_id",
  "OFF-": "offer_id",
  "PDR-": "request_id",
  "COL-": "collection_id",
  "REP-": "sales_rep_id",
};

function chipKind(id: string): string {
  for (const [prefix, kind] of Object.entries(CHIP_KIND)) {
    if (id.startsWith(prefix)) return kind;
  }
  return "id";
}

function HtmlWithChips({ html }: { html: string }) {
  // Split on chip tokens and render chips inline inside a wrapper
  const parts = html.split(CHIP_RE);
  // parts alternates: [htmlOrText, chipId, htmlOrText, chipId, ...]
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) {
      if (parts[i]) {
        nodes.push(
          <span
            key={i}
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(parts[i], {
                ALLOWED_TAGS: ["p", "strong", "em", "ol", "ul", "li", "br", "pre", "code",
                  "blockquote", "h2", "h3", "h4", "table", "thead", "tbody", "tr", "th", "td"],
                ALLOWED_ATTR: [],
              }),
            }}
          />
        );
      }
    } else {
      const id = parts[i];
      nodes.push(<Chip key={i} kind={chipKind(id)} id={id} />);
    }
  }
  return <>{nodes}</>;
}

export function MarkdownContent({ text }: { text: string }) {
  // Escape chip tokens from markdown processing by temporarily replacing brackets
  const PLACEHOLDER = "\x00CHIP\x00";
  const chips: string[] = [];
  const escaped = text.replace(CHIP_RE, (_, id) => {
    chips.push(id);
    return `${PLACEHOLDER}${chips.length - 1}${PLACEHOLDER}`;
  });

  const html = marked.parse(escaped, { async: false }) as string;

  // Restore chip tokens
  const restored = html.replace(
    new RegExp(`${PLACEHOLDER}(\\d+)${PLACEHOLDER}`, "g"),
    (_, idx) => `[${chips[Number(idx)]}]`
  );

  return <HtmlWithChips html={restored} />;
}

function ToolTraceAccordion({ traces }: { traces: ToolTrace[] }) {
  const [open, setOpen] = useState(false);
  if (traces.length === 0) return null;
  return (
    <div className="tool-trace">
      <button
        type="button"
        className="tool-trace-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{open ? "▲" : "▼"}</span>
        {L.copilotTraceLabel} ({traces.length})
      </button>
      {open && (
        <div className="tool-trace-body">
          {traces.map((t, i) => (
            <div key={i} className="tool-trace-item">
              <strong>{t.tool}</strong>
              {" — "}
              {JSON.stringify(t.args)}
              {t.result_preview && (
                <span style={{ opacity: 0.6 }}> → {t.result_preview.slice(0, 120)}…</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReasoningAccordion({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <div className="tool-trace">
      <button
        type="button"
        className="tool-trace-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{open ? "▲" : "▼"}</span>
        {L.copilotReasoningLabel}
      </button>
      {open && <div className="tool-trace-body copilot-reasoning">{text}</div>}
    </div>
  );
}

type BubbleMsg = ChatMessage & { traces?: ToolTrace[]; reasoning?: string };

const STARTERS = [
  "وضعیت مشتری C_DEMO01 چیست؟",
  "کدام مشتریان در معرض ریزش‌اند؟",
  "زنجیره کیفیت برای C_DEMO01 را نشان بده.",
];

export function CopilotPage() {
  const [messages, setMessages] = useState<BubbleMsg[]>([]);
  const { asOf } = useAsOf();
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startersVisible, setStartersVisible] = useState(true);
  const threadRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-scroll to bottom
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || thinking) return;
    setStartersVisible(false);
    setError(null);

    const userMsg: BubbleMsg = { role: "user", content: trimmed };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput("");

    setThinking(true);
    try {
      const res = await postCopilotChat(
        nextMessages.map(({ role, content }) => ({ role, content })),
        asOf,
      );
      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content: res.content,
          traces: res.tool_traces,
          reasoning: res.reasoning,
        },
      ]);
    } catch (e) {
      setError(L.copilotError);
    } finally {
      setThinking(false);
      textareaRef.current?.focus();
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  }

  // Auto-resize textarea
  function handleInput(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setInput(e.target.value);
    const el = e.target;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }

  return (
    <div className="copilot-page">
      <div className="copilot-header">
        <h1>{L.copilot}</h1>
        <p>پرسش‌هایت را درباره مشتریان، محصولات، و کیفیت بپرس.</p>
      </div>

      <div className="copilot-thread" ref={threadRef}>
        {messages.length === 0 && (
          <div className="copilot-empty">
            {L.copilotEmpty}
            {startersVisible && (
              <div className="copilot-starters">
                {STARTERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="copilot-starter-btn"
                    onClick={() => void send(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {messages.map((msg, i) => (
          <div key={i} className={`copilot-bubble ${msg.role}`}>
            <span className="bubble-role">
              {msg.role === "user" ? "شما" : "کوپایلت"}
            </span>
            <div className="bubble-body">
              {msg.role === "assistant" ? (
                <MarkdownContent text={msg.content} />
              ) : (
                msg.content
              )}
            </div>
            {msg.role === "assistant" && msg.reasoning && (
              <ReasoningAccordion text={msg.reasoning} />
            )}
            {msg.role === "assistant" && msg.traces && (
              <ToolTraceAccordion traces={msg.traces} />
            )}
          </div>
        ))}

        {thinking && (
          <div className="copilot-thinking">
            <span>{L.copilotThinking}</span>
            <div className="thinking-dots">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>

      <div className="copilot-input-area">
        <div className="copilot-input-row">
          <textarea
            ref={textareaRef}
            className="copilot-input"
            placeholder={L.copilotPlaceholder}
            value={input}
            onChange={handleInput}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={thinking}
            aria-label={L.copilotPlaceholder}
          />
          <button
            type="button"
            className="copilot-send-btn"
            onClick={() => void send(input)}
            disabled={thinking || !input.trim()}
          >
            {L.copilotSend}
          </button>
        </div>
        {error && <div className="copilot-error">{error}</div>}
      </div>
    </div>
  );
}
