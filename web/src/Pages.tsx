import { useEffect, useState, type FormEvent } from "react";
import {
  Affix,
  Alert,
  Button,
  ButtonLink,
  Dialog,
  DropdownMenu,
  EmptyState,
  Field,
  Icon,
  type IconName,
  Input,
  InputGroup,
  MenuItem,
  MenuSeparator,
  Radio,
  Spinner,
} from "@flatwork-ui/react";
import { ApiError, send, type HubPage } from "./api";
import type { Messages } from "./i18n";
import { navigate } from "./router";

// My pages (designs: NewPage, Page, CantEmbed): a person's own pages, each
// showing one site. Only theirs; the server answers for no one else.

function errorText(m: Messages, e: unknown): string {
  return m.errors[e instanceof ApiError ? e.code : "other"] ?? m.errors.other;
}

export function host(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname === "/" ? "" : u.pathname);
  } catch {
    return url;
  }
}

/** A page's site icon (its favicon), or the page icon when it has none.
 *  The address is in the URL so a changed page fetches its new icon. */
export function PageIcon({ page, size = 20 }: { page: HubPage; size?: number }) {
  const [failed, setFailed] = useState<string>();
  if (failed === page.url) return <Icon name="article" size={size} />;
  return (
    <img
      className="hub-favicon"
      src={`/api/pages/${page.id}/favicon?site=${encodeURIComponent(new URL(page.url).host)}`}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(page.url)}
    />
  );
}

/** The address without https://, for the field that has it as an affix. */
const bare = (url: string) => url.replace(/^https:\/\//i, "");

/** What the server found at an address (POST /api/pages/check). */
interface Site {
  status: "ok" | "unreachable" | "private";
  refused: string;
}

type Check = { state: "idle" } | { state: "checking" } | { state: "invalid" } | { state: "done"; site: Site };

/** Checks the address as it's typed, once typing pauses: whether the site
 *  answers and may show inside the hub. An unchanged address of a page
 *  being edited isn't asked again. */
function useSiteCheck(url: string, page?: HubPage): Check {
  const [check, setCheck] = useState<Check>({ state: "idle" });
  useEffect(() => {
    const address = url.trim();
    if (!address) {
      setCheck({ state: "idle" });
      return;
    }
    if (page && "https://" + address === page.url) {
      setCheck({ state: "done", site: { status: "ok", refused: page.refused } });
      return;
    }
    setCheck({ state: "checking" });
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const site = await send<Site>("POST", "/api/pages/check", { url: "https://" + address });
        if (current) setCheck({ state: "done", site });
      } catch {
        if (current) setCheck({ state: "invalid" });
      }
    }, 600);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [url, page]);
  return check;
}

/** One line under the address: what the check found. */
function SiteStatus({ m, check }: { m: Messages; check: Check }) {
  if (check.state === "idle") return null;
  const [icon, text, tone]: [IconName | "", string, string] =
    check.state === "checking"
      ? ["", m.siteChecking, "muted"]
      : check.state === "invalid"
        ? ["error", m.siteInvalid, "error"]
        : check.site.status === "unreachable"
          ? ["error", m.siteUnreachable, "error"]
          : check.site.status === "private"
            ? ["lock", m.sitePrivate, "muted"]
            : check.site.refused
              ? ["block", m.siteRefused, "muted"]
              : ["check_circle", m.siteEmbeddable, "success"];
  return (
    <p role="status" className={`hub-site-status is-${tone}`}>
      {icon ? <Icon name={icon} size={16} aria-hidden="true" /> : <Spinner />}
      <span>{text}</span>
    </p>
  );
}

/** New page or edit one: title, address and where it opens, one form. */
export function PageDialog({
  m,
  page,
  onClose,
  onSaved,
}: {
  m: Messages;
  /** The page to edit; none for a new one. */
  page?: HubPage;
  onClose: () => void;
  onSaved: (p: HubPage) => void;
}) {
  const [title, setTitle] = useState(page?.title ?? "");
  const [url, setUrl] = useState(page ? bare(page.url) : "");
  const [newTab, setNewTab] = useState(page?.newTab ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const check = useSiteCheck(url, page);
  const site = check.state === "done" ? check.site : undefined;
  // A site that refuses framing can only open in a new tab.
  const refused = !!site?.refused;
  const opensInTab = newTab || refused;
  const canSave = !!title.trim() && !!site && site.status !== "unreachable";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setError(undefined);
    try {
      const body = { title, url: url.includes("://") ? url : "https://" + url, newTab: opensInTab };
      const saved = page
        ? await send<HubPage>("PUT", `/api/pages/${page.id}`, body)
        : await send<HubPage>("POST", "/api/pages", body);
      onSaved(saved);
    } catch (err) {
      setError(errorText(m, err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={page ? m.editPage : m.newPage}
      subtitle={page ? m.editPageSub : m.newPageSub}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {m.cancel}
          </Button>
          <Button type="submit" form="page-form" variant="primary" loading={busy} disabled={!canSave}>
            {page ? m.save : m.createPage}
          </Button>
        </>
      }
    >
      <form id="page-form" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <Field label={m.pageTitle} id="page-title">
          <Input
            id="page-title"
            required
            maxLength={80}
            autoFocus
            value={title}
            placeholder={m.pageTitlePlaceholder}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <Field label={m.pageAddress} id="page-url">
            <InputGroup>
              <Affix boxed>https://</Affix>
              <Input
                id="page-url"
                mono
                required
                inputMode="url"
                value={url}
                placeholder={m.pageAddressPlaceholder}
                aria-describedby="page-url-status"
                // Pasting a whole address works too: the field has https:// already.
                onChange={(e) => setUrl(bare(e.target.value))}
              />
            </InputGroup>
          </Field>
          <div id="page-url-status">
            <SiteStatus m={m} check={check} />
          </div>
        </div>
        <div role="radiogroup" aria-labelledby="page-open-label" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="fw-t-label" id="page-open-label">
            {m.pageOpens}
          </span>
          <Radio
            name="page-open"
            label={m.opensInHub}
            description={refused ? m.opensInHubRefused : m.opensInHubHelp}
            checked={!opensInTab}
            disabled={refused}
            className={refused ? "hub-choice-off" : undefined}
            onChange={() => setNewTab(false)}
          />
          <Radio
            name="page-open"
            label={m.opensInTab}
            description={m.opensInTabHelp}
            checked={opensInTab}
            onChange={() => setNewTab(true)}
          />
        </div>
        {error && <Alert tone="error">{error}</Alert>}
      </form>
    </Dialog>
  );
}

/** Where a page's link goes: inside the hub, or its site in a new tab. */
export function pageLink(p: HubPage): { href: string; newTab: boolean } {
  return p.newTab ? { href: p.url, newTab: true } : { href: `/pages/${p.id}`, newTab: false };
}

/** The ⋯ menu of a page, the same in the sidebar, on Home and on the page:
 *  edit, move, delete. It keeps its own dialogs. */
export function PageMenu({
  m,
  page,
  pages,
  setPages,
  variant = "ghost",
}: {
  m: Messages;
  page: HubPage;
  pages: HubPage[];
  setPages: (p: HubPage[]) => void;
  variant?: "ghost" | "secondary";
}) {
  const [dialog, setDialog] = useState<"edit" | "delete">();
  const [error, setError] = useState<string>();
  const i = pages.findIndex((p) => p.id === page.id);

  async function run(action: () => Promise<void>) {
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(errorText(m, e));
    }
  }

  const move = (by: number) =>
    run(async () => {
      const next = [...pages];
      [next[i], next[i + by]] = [next[i + by]!, next[i]!];
      setPages(next);
      await send("PUT", "/api/pages/order", { ids: next.map((p) => p.id) });
    });

  const remove = () =>
    run(async () => {
      await send("DELETE", `/api/pages/${page.id}`);
      setDialog(undefined);
      setPages(pages.filter((p) => p.id !== page.id));
      if (location.pathname === `/pages/${page.id}`) navigate("/");
    });

  return (
    <>
      <DropdownMenu
        alignEnd
        label={m.pageMenu(page.title)}
        trigger={
          <Button variant={variant} size="sm" iconOnly aria-label={m.pageMenu(page.title)} title={m.pageOptions}>
            <Icon name="more_horiz" />
          </Button>
        }
      >
        <MenuItem icon={<Icon name="edit" />} onClick={() => setDialog("edit")}>
          {m.editPage}
        </MenuItem>
        <MenuItem icon={<Icon name="arrow_upward" />} disabled={i <= 0} onClick={() => move(-1)}>
          {m.moveUpPage}
        </MenuItem>
        <MenuItem icon={<Icon name="arrow_downward" />} disabled={i === pages.length - 1} onClick={() => move(1)}>
          {m.moveDownPage}
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Icon name="delete" />} danger onClick={() => setDialog("delete")}>
          {m.deletePage}
        </MenuItem>
      </DropdownMenu>

      {dialog === "edit" && (
        <PageDialog
          m={m}
          page={page}
          onClose={() => setDialog(undefined)}
          onSaved={(saved) => {
            setDialog(undefined);
            setPages(pages.map((p) => (p.id === saved.id ? saved : p)));
          }}
        />
      )}
      {dialog === "delete" && (
        <Dialog
          open
          alert
          onClose={() => setDialog(undefined)}
          title={m.deletePageTitle(page.title)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(undefined)}>
                {m.cancel}
              </Button>
              <Button variant="danger" onClick={remove}>
                {m.delete}
              </Button>
            </>
          }
        >
          <p className="fw-t-body">{m.deletePageText}</p>
          {error && <Alert tone="error">{error}</Alert>}
        </Dialog>
      )}
      {/* A failed move: the menu is closed by then, so say it here. */}
      {error && dialog !== "delete" && (
        <Dialog
          open
          alert
          onClose={() => setError(undefined)}
          title={m.pageOptions}
          footer={<Button onClick={() => setError(undefined)}>{m.close}</Button>}
        >
          <Alert tone="error">{error}</Alert>
        </Dialog>
      )}
    </>
  );
}

/** One page: the site in a sandboxed frame, or a card that opens it. */
export function PageView({
  m,
  pages,
  id,
  setPages,
}: {
  m: Messages;
  pages: HubPage[];
  id: number;
  setPages: (p: HubPage[]) => void;
}) {
  const [reloads, setReloads] = useState(0);
  const page = pages.find((p) => p.id === id);

  if (!page) {
    return (
      <EmptyState
        icon={<Icon name="link_off" />}
        title={m.pageNotFound}
        action={<Button onClick={() => navigate("/")}>{m.backHome}</Button>}
      />
    );
  }

  const where = host(page.url);
  const siteHost = new URL(page.url).host;

  return (
    <div className="hub-page">
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", minWidth: 0 }}>
          <h1 className="fw-t-title">{page.title}</h1>
          <span className="fw-t-mono fw-t-muted hub-page-host">{where}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {!page.refused && (
            <>
              <Button variant="ghost" size="sm" iconOnly aria-label={m.reloadPage} title={m.reloadPage} onClick={() => setReloads((n) => n + 1)}>
                <Icon name="refresh" />
              </Button>
              <ButtonLink
                variant="ghost"
                size="sm"
                iconOnly
                href={page.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={m.openInNewTab}
                title={m.openInNewTab}
              >
                <Icon name="open_in_new" />
              </ButtonLink>
            </>
          )}
          <PageMenu m={m} page={page} pages={pages} setPages={setPages} variant="secondary" />
        </div>
      </header>

      {page.refused ? (
        <section aria-labelledby="noembed-title" className="hub-frame" style={{ display: "grid", placeItems: "center", padding: 40 }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, maxWidth: 420, textAlign: "center" }}>
            <span className="fw-empty-icon">
              <Icon name="link_off" />
            </span>
            <h2 className="fw-t-heading" id="noembed-title">
              {m.cantEmbedTitle(page.title)}
            </h2>
            <p className="fw-t-body fw-t-muted">{m.cantEmbedText(siteHost)}</p>
            <ButtonLink variant="primary" href={page.url} target="_blank" rel="noopener noreferrer" leadingIcon={<Icon name="open_in_new" />}>
              {m.openSite(siteHost)}
            </ButtonLink>
            <span className="fw-t-caption">
              {m.checkedWhenSaved} <code>{page.refused}</code>
            </span>
          </div>
        </section>
      ) : (
        <section aria-label={m.embedded(siteHost)} className="hub-frame">
          {/* Another origin, sandboxed: it may run its own scripts and forms
              and open popups, but not navigate the hub. The key reloads it. */}
          <iframe
            key={`${page.url}#${reloads}`}
            src={page.url}
            title={page.title}
            sandbox="allow-scripts allow-forms allow-popups allow-same-origin"
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </section>
      )}

    </div>
  );
}
