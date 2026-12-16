import { useEffect, useState } from "react";
import { Alert, Badge, ButtonLink, Card, CardBody, CardFooter, CardHeader, Icon, List, ListItem, Spinner } from "@flatwork-ui/react";
import { getJSON } from "./api";
import type { Messages } from "./i18n";
import { errorText } from "./usePicture";

// Settings > Security: the person's authenticator apps. Adding and removing
// one happens on Keycloak's own pages (/auth/account-action on the server),
// so the secret is only ever between Keycloak and the person, and Keycloak
// asks for their password again first. The hub only shows what's there.

interface Authenticator {
  id: string;
  label: string;
  /** Unix milliseconds. */
  created: number;
}

/** What Keycloak said about the action they just came back from. */
function readOutcome(m: Messages): { tone: "success" | "info" | "error"; text: string } | undefined {
  const q = new URLSearchParams(location.search);
  const action = q.get("action");
  const status = q.get("status");
  if (!action || !status) return undefined;
  // Once shown, a reload shouldn't show it again.
  history.replaceState(null, "", location.pathname);
  if (status === "cancelled") return { tone: "info", text: m.otpCancelled };
  if (status !== "success") return { tone: "error", text: m.otpFailed };
  return { tone: "success", text: action === "otp-remove" ? m.otpRemoved : m.otpAdded };
}

const setupURL = "/auth/account-action?do=otp-setup";
const removeURL = (id: string) => "/auth/account-action?" + new URLSearchParams({ do: "otp-remove", credential: id }).toString();

export function Security({ m }: { m: Messages }) {
  const [outcome] = useState(() => readOutcome(m));
  const [list, setList] = useState<Authenticator[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    getJSON<{ authenticators: Authenticator[] }>("/api/me/security").then(
      (r) => setList(r.authenticators),
      (e) => setError(errorText(m, e)),
    );
  }, [m]);

  const on = !!list && list.length > 0;

  return (
    <Card aria-labelledby="otp-title">
      <CardHeader
        action={
          list && (
            <Badge tone={on ? "success" : "neutral"} dot>
              {on ? m.otpOn : m.otpOff}
            </Badge>
          )
        }
      >
        <div>
          <h2 className="fw-card-title" id="otp-title">
            {m.otpTitle}
          </h2>
          <p className="fw-card-sub">{m.otpSub}</p>
        </div>
      </CardHeader>
      <CardBody style={{ gap: 16 }}>
        {outcome && <Alert tone={outcome.tone}>{outcome.text}</Alert>}
        {!list && !error && <Spinner label={m.loading} />}
        {list && list.length === 0 && <p className="fw-t-body fw-t-muted">{m.otpNone}</p>}
        {on && (
          <List>
            {list.map((a) => (
              <ListItem
                key={a.id}
                title={a.label || m.otpDefaultLabel}
                meta={m.otpAdded_on(new Date(a.created).toLocaleDateString(m.dateLocale, { dateStyle: "long" }))}
                trailing={
                  <ButtonLink variant="ghost" size="sm" href={removeURL(a.id)} leadingIcon={<Icon name="delete" />}>
                    {m.otpRemove}
                  </ButtonLink>
                }
              />
            ))}
          </List>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="fw-t-label">{m.otpHowTitle}</span>
          <ol className="fw-t-body" style={{ margin: 0, paddingInlineStart: 20, display: "flex", flexDirection: "column", gap: 4 }}>
            <li>{m.otpStep1}</li>
            <li>{m.otpStep2}</li>
            <li>{m.otpStep3}</li>
          </ol>
          <span className="fw-t-caption">{m.otpKeyHelp}</span>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
      </CardBody>
      <CardFooter style={{ justifyContent: "flex-end" }}>
        <ButtonLink variant="primary" size="sm" href={setupURL} leadingIcon={<Icon name={on ? "add" : "lock"} />}>
          {on ? m.otpAddAnother : m.otpSetUp}
        </ButtonLink>
      </CardFooter>
    </Card>
  );
}
