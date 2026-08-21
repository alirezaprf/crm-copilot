import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type ProgressTask = "actions" | "exploreList" | "customerTimeline";

/** Edit these estimates to tune how quickly each page-load bar advances. */
export const PROGRESS_TIMES_MS: Record<ProgressTask, number> = {
  actions: 8_000,
  exploreList: 5_000,
  customerTimeline: 12_000,
};

const LABELS: Record<ProgressTask, string> = {
  actions: "در حال آماده‌سازی اقدام‌های پیشنهادی",
  exploreList: "در حال بارگذاری فهرست مشتریان",
  customerTimeline: "در حال ساخت تایم‌لاین مشتری",
};

type Job = { id: number; task: ProgressTask; startedAt: number };
type StartProgress = (task: ProgressTask) => () => void;

const ProgressContext = createContext<StartProgress | null>(null);

function ProgressBar({ jobs }: { jobs: Job[] }) {
  const [now, setNow] = useState(Date.now());
  const [visible, setVisible] = useState(false);
  const wasActive = useRef(false);

  useEffect(() => {
    if (jobs.length > 0) {
      wasActive.current = true;
      setVisible(true);
      setNow(Date.now());
      const timer = window.setInterval(() => setNow(Date.now()), 100);
      return () => window.clearInterval(timer);
    }
    if (wasActive.current) {
      wasActive.current = false;
      const timer = window.setTimeout(() => setVisible(false), 300);
      return () => window.clearTimeout(timer);
    }
    setVisible(false);
  }, [jobs.length]);

  const progress = jobs.length === 0
    ? 100
    : Math.min(...jobs.map((job) => {
        const duration = Math.max(1, PROGRESS_TIMES_MS[job.task]);
        return Math.min(95, ((now - job.startedAt) / duration) * 95);
      }));
  const label = jobs.length > 0
    ? [...new Set(jobs.map((job) => LABELS[job.task]))].join(" و ")
    : "انجام شد";

  return (
    <div className={`global-progress${visible ? " visible" : ""}`} aria-hidden={!visible}>
      <div
        className="global-progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress)}
      >
        <i style={{ inlineSize: `${progress}%` }} />
      </div>
      <span>{label}</span>
    </div>
  );
}

export function GlobalProgressProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const nextId = useRef(0);

  const start = useCallback<StartProgress>((task) => {
    const id = ++nextId.current;
    setJobs((current) => [...current, { id, task, startedAt: Date.now() }]);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      setJobs((current) => current.filter((job) => job.id !== id));
    };
  }, []);

  return (
    <ProgressContext.Provider value={start}>
      <ProgressBar jobs={jobs} />
      {children}
    </ProgressContext.Provider>
  );
}

export function useGlobalProgress(): StartProgress {
  const start = useContext(ProgressContext);
  if (!start) throw new Error("useGlobalProgress must be used inside GlobalProgressProvider");
  return start;
}
