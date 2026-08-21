/**
 * Customer agent — the chat widget that sits on the profile.
 *
 * It already knows who it is looking at: the backend puts this customer's
 * timeline in the prompt before the first question. So the rep asks "چرا خریدش
 * افتاده؟", not "وضعیت مشتری C_DEMO01 چیست؟".
 *
 * "Now" is the Time Machine. Moving the scrubber rebuilds the context, which is
 * why the thread resets with it — answers from a different date would be
 * quietly wrong.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AgentContext,
  type ChatMessage,
  type ToolTrace,
  postCustomerAgentChat,
} from "../api";
import { jalali } from "../format";
import { MarkdownContent } from "./Copilot";
import "./CustomerAgent.css";

type Bubble = ChatMessage & { traces?: ToolTrace[]; reasoning?: string };

/** Questions this customer's own data makes worth asking. */
function starters(d: {
  churnFlag: boolean;
  openComplaints: number;
  outstanding: number;
  qcFail: number;
}): string[] {
  const out: string[] = [];
  if (d.churnFlag) out.push("چرا خریدش افت کرده؟ زنجیره شواهد را نشان بده.");
  if (d.openComplaints > 0) out.push("شکایت‌های باز چیست و به کدام لات وصل‌اند؟");
  if (d.qcFail > 0) out.push("کدام لات‌ها QC مردود داشتند و چه اثری گذاشتند؟");
  if (d.outstanding > 0) out.push("وضعیت وصول و مانده‌اش چطور است؟");
  out.push("با هم‌سگمنت‌هایش مقایسه کن — کجا بهتر و کجا بدتر است؟");
  out.push("برای تماس بعدی چه بگویم؟");
  return out.slice(0, 4);
}

function ContextNote({ ctx }: { ctx: AgentContext }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ca-ctx">
      <button type="button" className="ca-ctx-toggle" onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? "▲" : "▼"}</span>
        {ctx.events_recent} رویداد کامل
        {ctx.has_summary ? ` + خلاصهٔ ${ctx.events_summarized} رویداد قدیمی‌تر` : ""}
        {" · تا "}
        <span className="mono">{jalali(ctx.as_of)}</span>
      </button>
      {open && (
        <dl className="ca-ctx-body">
          <div>
            <dt>امروزِ عامل</dt>
            <dd className="mono">{jalali(ctx.as_of)}</dd>
          </div>
          <div>
            <dt>تایم‌لاین کامل از</dt>
            <dd className="mono">{jalali(ctx.context_start)}</dd>
          </div>
          <div>
            <dt>پنجرهٔ {ctx.window_days} روزه</dt>
            <dd>
              {ctx.events_in_window} رویداد
              {ctx.floor_applied && (
                <span className="ca-ctx-flag">
                  {" "}
                  — کمتر از کف، پنجره تا {jalali(ctx.context_start)} عقب رفت
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt>خلاصه‌شده</dt>
            <dd>
              {ctx.has_summary
                ? `${ctx.events_summarized} رویداد${ctx.summary_cached ? " (از حافظه)" : ""}`
                : "—"}
            </dd>
          </div>
          <div>
            <dt>کل رویدادها</dt>
            <dd>{ctx.events_total}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}

export function CustomerAgent({
  customerId,
  asOf,
  churnFlag = false,
  openComplaints = 0,
  outstanding = 0,
  qcFail = 0,
}: {
  customerId: string;
  asOf: string | null;
  churnFlag?: boolean;
  openComplaints?: number;
  outstanding?: number;
  qcFail?: number;
}) {
  const [messages, setMessages] = useState<Bubble[]>([]);
  const [ctx, setCtx] = useState<AgentContext | null>(null);
  const [priming, setPriming] = useState(true);
  const [thinking, setThinking] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  const suggestions = useMemo(
    () => starters({ churnFlag, openComplaints, outstanding, qcFail }),
    [churnFlag, openComplaints, outstanding, qcFail],
  );

  // A new customer or a new date is a new context. Priming builds the summary
  // while the rep is still reading the page, so the first question is not the
  // one that pays for it.
  //
  // Debounced harder than the page's own fetch: every scrubber stop is a cache
  // miss and a fresh summarize call, so firing on each step of a drag would
  // bill an LLM round trip per pixel. Wait until the slider is let go.
  useEffect(() => {
    let live = true;
    setMessages([]);
    setCtx(null);
    setError(null);
    setPriming(true);
    const t = window.setTimeout(() => {
      postCustomerAgentChat(customerId, [], asOf)
        .then((r) => live && setCtx(r.context))
        .catch((e) => live && setError(String(e)))
        .finally(() => live && setPriming(false));
    }, 700);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [customerId, asOf]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || thinking) return;
    setError(null);
    const next = [...messages, { role: "user", content: trimmed } as Bubble];
    setMessages(next);
    setInput("");
    setThinking(true);
    try {
      const res = await postCustomerAgentChat(
        customerId,
        next.map(({ role, content }) => ({ role, content })),
        asOf,
      );
      setCtx(res.context);
      setMessages([
        ...next,
        {
          role: "assistant",
          content: res.content,
          traces: res.tool_traces,
          reasoning: res.reasoning,
        },
      ]);
    } catch {
      setError("پاسخ نگرفتیم. دوباره تلاش کن.");
    } finally {
      setThinking(false);
      boxRef.current?.focus();
    }
  }

  return (
    <section className="ca">
      <header className="ca-head">
        <span className="ca-title">💬 بپرس دربارهٔ این مشتری</span>
        <span className="ca-sub">
          تایم‌لاین همین صفحه، تا تاریخ ماشین زمان، از قبل در حافظهٔ عامل است.
        </span>
        {ctx && <ContextNote ctx={ctx} />}
      </header>

      <div className="ca-thread" ref={threadRef}>
        {messages.length === 0 && (
          <div className="ca-empty">
            {priming ? (
              <span className="ca-priming">در حال خواندن تایم‌لاین این مشتری…</span>
            ) : (
              <>
                <p>یکی را بزن، یا خودت بپرس:</p>
                <div className="ca-starters">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="ca-starter"
                      onClick={() => void send(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} className={`ca-bubble ${m.role}`}>
            <span className="ca-role">{m.role === "user" ? "شما" : "عامل"}</span>
            <div className="ca-body">
              {m.role === "assistant" ? <MarkdownContent text={m.content} /> : m.content}
            </div>
            {m.role === "assistant" && m.traces && m.traces.length > 0 && (
              <ToolTraces traces={m.traces} />
            )}
          </div>
        ))}

        {thinking && (
          <div className="ca-thinking">
            <span>در حال بررسی پرونده…</span>
            <div className="ca-dots">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>

      <div className="ca-input-row">
        <textarea
          ref={boxRef}
          className="ca-input"
          rows={1}
          placeholder="مثلاً: چرا خریدش افت کرده؟"
          aria-label="پرسش دربارهٔ این مشتری"
          value={input}
          disabled={priming || thinking}
          onChange={(e) => {
            setInput(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = `${e.target.scrollHeight}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
        />
        <button
          type="button"
          className="ca-send"
          disabled={priming || thinking || !input.trim()}
          onClick={() => void send(input)}
        >
          بپرس
        </button>
      </div>
      {error && <div className="ca-error">{error}</div>}
    </section>
  );
}

function ToolTraces({ traces }: { traces: ToolTrace[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ca-traces">
      <button type="button" className="ca-traces-toggle" onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? "▲" : "▼"}</span>
        {traces.length} ابزار
      </button>
      {open && (
        <div className="ca-traces-body">
          {traces.map((t, i) => (
            <div key={i} className="ca-trace">
              <strong className="mono">{t.tool}</strong>
              <span className="mono" dir="ltr">
                {JSON.stringify(t.args)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
