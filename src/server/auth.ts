import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const cookieName = "crm_session";
const lifetime = 8 * 60 * 60;
type OperatorSession = { operator: string; csrf: string; expires: number };

export function secureEquals(left: string, right: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

function sign(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createSession(operator: string, secret: string, now = Date.now()) {
  const csrf = randomBytes(24).toString("base64url");
  const session = { operator, csrf, expires: now + lifetime * 1000 };
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  return { csrf, token: `${payload}.${sign(payload, secret)}` };
}

export function readSession(request: Request, secret: string, now = Date.now()): OperatorSession | null {
  const token = request.headers.get("cookie")?.split(";").map((item) => item.trim())
    .find((item) => item.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  const [payload, signature, extra] = token?.split(".") ?? [];
  if (!payload || !signature || extra || !secureEquals(signature, sign(payload, secret))) return null;
  try {
    const session: OperatorSession = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return session.expires > now && session.operator && session.csrf ? session : null;
  } catch {
    return null;
  }
}

export function sessionCookie(token: string, secure: boolean) {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? lifetime : 0}${secure ? "; Secure" : ""}`;
}

export function validateMutation(request: Request, origin: string, csrf?: string) {
  return request.headers.get("origin") === new URL(origin).origin &&
    (csrf === undefined || secureEquals(request.headers.get("x-csrf-token") ?? "", csrf));
}
