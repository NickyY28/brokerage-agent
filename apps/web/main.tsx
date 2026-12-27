import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  createRouter,
  createRootRoute,
  createRoute,
  Link,
  Outlet,
  RouterProvider,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { createTRPCClient, httpLink } from "@trpc/client";
import type { Router } from "@/apps/api/main";
import type { Report } from "@/libs/core/report";
import "@/apps/web/site.css";

const api = createTRPCClient<Router>({ links: [httpLink({ url: "/trpc" })] });
const root = createRootRoute({
  component: Layout,
  loader: () => api.history.query(),
  errorComponent: () => (
    <main>
      Unable to load workspace. <a href="/">Try again</a>
    </main>
  ),
});
const home = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: Home,
});
const detail = createRoute({
  getParentRoute: () => root,
  path: "/runs/$id",
  loader: ({ params }) => api.run.query(params.id),
  component: Detail,
});
const router = createRouter({
  routeTree: root.addChildren([home, detail]),
  defaultPreload: false,
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

function Layout() {
  const { runs } = root.useLoaderData();
  const pendingDetail = useRouterState({
    select: (s) =>
      s.matches.some(
        (m) =>
          m.loaderData &&
          "status" in m.loaderData &&
          m.loaderData.status === "queued",
      ),
  });
  const pending = pendingDetail || runs.some((r) => r.status === "queued");
  useEffect(() => {
    if (!pending) return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await router.invalidate();
      } finally {
        busy = false;
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [pending]);
  return (
    <>
      <header>
        <nav>
          <Link className="brand" to="/">
            <span>◩</span> Broker Agent
          </Link>
          <small>Motor brokerage</small>
          <a href="#history">History ({runs.length})</a>
          <Link className="button" to="/">
            ＋ New analysis
          </Link>
        </nav>
      </header>
      <main>
        <Outlet />
        <div className="bar" id="history">
          <h2>Run history</h2>
          <small>{runs.length} saved</small>
        </div>
        {runs.map((r) => (
          <Link key={r.id} className="run" to="/runs/$id" params={{ id: r.id }}>
            <b>{r.insurer || "Policy"}</b>
            <span>{r.filename}</span>
            <time>{new Date(r.created).toLocaleString()}</time>
            <strong className={r.status}>{r.status}</strong> ↗
          </Link>
        ))}
        {!runs.length && (
          <p>
            Analysed uploads will appear here. Sample reports stay separate.
          </p>
        )}
      </main>
    </>
  );
}
function Home() {
  const { samples, hybrid } = root.useLoaderData();
  const [file, setFile] = useState<File>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      setMessage("Choose a PDF up to 25 MB.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(
        "/runs?filename=" + encodeURIComponent(file.name),
        {
          method: "POST",
          body: file,
          headers: { "Content-Type": "application/pdf" },
        },
      );
      if (!response.ok) throw Error();
      const { id } = await response.json();
      await navigate({ to: "/runs/$id", params: { id } });
    } catch {
      setMessage("Upload failed. Check your PDF and connection.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <section className="hero">
        <div>
          <small className="eyebrow">Private car · India</small>
          <h1>
            Trace the rate
            <br />
            to its <em>source.</em>
          </h1>
          <p>
            Upload a motor policy to check OD and TP brokerage against four
            insurer grids. Inspect each lookup, down to the cell.
          </p>
        </div>
        <form onSubmit={upload}>
          <label>
            <span className="icon">⇧</span>
            <b>{file?.name || "Drop a policy PDF here"}</b>
            <span>
              or <u>browse files</u> · up to 25 MB
            </span>
            <input
              type="file"
              required
              accept="application/pdf,.pdf"
              onChange={(e) => {
                setFile(e.target.files?.[0]);
                setMessage("");
              }}
            />
          </label>
          <button disabled={busy}>
            {busy ? (
              <>
                <span className="spinner" /> Uploading…
              </>
            ) : (
              "Analyse policy"
            )}
            <span>→</span>
          </button>
          <div id="message" role="status">
            {message ||
              (hybrid
                ? "Hybrid mode · Selected policy text may be sent to the configured model."
                : "Local mode · The PDF and report are saved in this workspace.")}
          </div>
        </form>
      </section>
      <div className="bar">
        <h2>Sample reports</h2>
        <small>{samples.length} policies</small>
      </div>
      <div className="cards">
        {samples.map((s, i) => (
          <Link key={s.id} to="/runs/$id" params={{ id: s.id }}>
            <small>
              0{i + 1}
              <span>↗</span>
            </small>
            <h3>{s.insurer}</h3>
            {s.cover} · {s.rto}
            <hr />
            <strong className={s.status}>{s.status}</strong>
          </Link>
        ))}
      </div>
    </>
  );
}
function Detail() {
  const { id } = detail.useParams();
  const { status, report, filename, stage } = detail.useLoaderData();

  return (
    <>
      <Link to="/">← Workspace</Link>
      <div className="bar">
        <h2>
          {report?.facts.insurer.value || "Policy"}{" "}
          <em>{report?.facts.cover.value}</em>
        </h2>
        <strong className={status}>
          {status === "queued" &&
          stage &&
          /^(Reading|Checking|Opening|Extracting)/.test(stage)
            ? "Processing"
            : status}
        </strong>
      </div>
      <p>
        {filename} ·{" "}
        <a href={"/runs/" + id + "/pdf"} download>
          Download PDF ↓
        </a>
      </p>
      {stage ? (
        <section className="progress" aria-busy="true">
          <div role="status">
            <span className="spinner" aria-hidden="true" />
            {stage}
          </div>
          <div className="track" aria-hidden="true">
            <span />
          </div>
          <p>
            Saved to history. You can leave this page and return while the
            analysis runs.
          </p>
        </section>
      ) : report ? (
        <Analysis key={id} report={report} />
      ) : (
        <p role="status">
          {status === "invalid"
            ? "Upload an unlocked PDF of 1–50 pages."
            : "Analysis failed. Try uploading the policy again."}
        </p>
      )}
    </>
  );
}
function Source({ source, gridId }: { source: string; gridId?: string }) {
  const { id } = detail.useParams();
  const samples = root.useLoaderData().samples;
  const [cells, setCells] = useState<{ address: string; value: string }[]>();
  const [message, setMessage] = useState("");
  const page = /^(Policy )?p\. (\d+)/.exec(source);
  const match = /(?:^|• )([^!•]+)!([A-Z]+\d+(?::[A-Z]+\d+)?)/.exec(source);
  if (page && (page[1] || gridId))
    return (
      <a
        target="_blank"
        rel="noopener"
        href={
          (page[1] ? "/runs/" + id + "/pdf" : "/grid/" + gridId) +
          "?view=1#page=" +
          page[2]
        }
      >
        {source} ↗
      </a>
    );
  if (!match || !gridId) return <>{source}</>;
  const book =
    match[1] === "CV RTO Mapping"
      ? samples.find((s) => s.insurer === "Go Digit")?.id
      : gridId;
  if (!book) return <>{source}</>;
  const query = new URLSearchParams({ sheet: match[1], range: match[2] });
  return (
    <details
      className="evidence"
      onToggle={async (e) => {
        if (!e.currentTarget.open || cells || message === "Loading cells…")
          return;
        setMessage("Loading cells…");
        try {
          const res = await fetch("/grid/" + book + "/cells?" + query);
          if (!res.ok) throw Error();
          setCells(await res.json());
          setMessage("");
        } catch {
          setMessage(
            "Preview unavailable for this range. Open the workbook to inspect it.",
          );
        }
      }}
    >
      <summary>{source}</summary>
      {message && <p role="status">{message}</p>}
      {cells?.map((c) => (
        <div key={c.address}>
          <mark>{c.address}</mark> {c.value || "Blank"}
        </div>
      ))}
      <a href={"/grid/" + book} download>
        Download workbook ↓
      </a>
    </details>
  );
}
function Analysis({ report: r }: { report: Report }) {
  const { id } = detail.useParams();
  const grid = root
    .useLoaderData()
    .samples.find((s) => s.insurer === r.facts.insurer.value);
  const json = URL.createObjectURL(
    new Blob([JSON.stringify(r, null, 2)], { type: "application/json" }),
  );
  useEffect(() => () => URL.revokeObjectURL(json), [json]);
  return (
    <>
      {r.trace[0]?.step.includes("Used local evidence only") && (
        <p className="model-warning" role="status">
          {r.trace[0].step}
        </p>
      )}
      <a download="report.json" href={json}>
        Download JSON ↓
      </a>
      <div className="metrics">
        {(["od", "tp"] as const).map((key) => {
          const item = r[key];
          return (
            <article key={key}>
              <small>
                {key} / {key === "od" ? "Own damage" : "Third party"}
              </small>
              <h2>
                {item.rate_percent !== null
                  ? item.rate_percent + "%"
                  : item.applicable === false
                    ? "Not applicable"
                    : r.status === "resolved"
                      ? "No separate rate"
                      : "Undetermined"}
              </h2>
            </article>
          );
        })}
        <article>
          <small>{r.confidence} confidence</small>
          <p>{r.reason}</p>
        </article>
      </div>
      <div className="columns">
        <section>
          <h2>Decision trace</h2>
          {grid && r.grid && (
            <a className="grid" href={"/grid/" + grid.id} download>
              {r.grid} ↓
            </a>
          )}
          <ol>
            {r.trace.map((t, i) => (
              <li key={i}>
                {t.step}
                <div className="citation">
                  <Source source={t.source} gridId={grid?.id} />
                </div>
              </li>
            ))}
          </ol>
        </section>
        <section>
          <h2>Policy facts</h2>
          <p>Open a page number to check the original PDF.</p>
          {Object.entries(r.facts).map(([key, f]) => (
            <div className="fact" key={key}>
              <span>{key.replaceAll("_", " ")}</span>
              <b>
                {f.value ?? "—"}
                {f.basis ? " *" : ""}
                {f.state && <small className="state">{f.state}</small>}
                {f.basis && <small className="basis">{f.basis}</small>}
                {f.issue && (
                  <small style={{ display: "block", color: "#874510" }}>
                    {f.state} {f.rawValue ? "(" + f.rawValue + ") " : ""}
                    {f.issue}
                    {f.conflicts?.map((c, i) => (
                      <small style={{ display: "block" }} key={i}>
                        {c.value ?? "Unknown"}{" "}
                        {c.page ? "(p. " + c.page + ")" : ""}
                      </small>
                    ))}
                  </small>
                )}
              </b>
              {f.page && (
                <a
                  className="page-link"
                  target="_blank"
                  rel="noopener"
                  href={
                    "/runs/" +
                    id +
                    "/pdf?view=1#page=" +
                    f.page +
                    "&search=" +
                    encodeURIComponent(String(f.value ?? ""))
                  }
                >
                  p. {f.page} ↗
                </a>
              )}
            </div>
          ))}
          <p>
            Amounts in INR · NCB in % · * Derived or disputed. A dash means no
            verified value.
          </p>
        </section>
      </div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <RouterProvider router={router} />,
);
