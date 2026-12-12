import { createHash } from "node:crypto";
import type { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import NaverProvider from "next-auth/providers/naver";
import CredentialsProvider from "next-auth/providers/credentials";
import { safeLocalCallbackUrl } from "./authRedirect";
import { DEV_PROVIDER_ID, LOCAL_PROVIDER_ID } from "./authIds";

export { DEV_PROVIDER_ID };
export type AuthProviderId = "google" | "naver";
type AuthEnvironment = Partial<Record<
  "NEXTAUTH_SECRET" | "NEXTAUTH_URL" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "NAVER_CLIENT_ID" | "NAVER_CLIENT_SECRET" | "NODE_ENV" | "DEV_LOGIN" | "LOCAL_ACCOUNTS", string
>>;

export function getAuthConfiguration(env: AuthEnvironment = process.env) {
  let origin: string | null = null;
  let loopback = false;
  try {
    const url = new URL(env.NEXTAUTH_URL ?? "");
    loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!url.username && !url.password && url.pathname === "/" && !url.search && !url.hash &&
      (url.protocol === "https:" || (url.protocol === "http:" && loopback && (env.NODE_ENV !== "production" || env.LOCAL_ACCOUNTS === "1")))) {
      origin = url.origin;
    }
  } catch { /* An absent or invalid public URL disables OAuth. */ }
  const ready = Boolean(origin && env.NEXTAUTH_SECRET?.trim());
  const oauth = ready && (env.NODE_ENV !== "production" || origin?.startsWith("https:"));
  return {
    ready,
    origin,
    localAccounts: ready && loopback && env.LOCAL_ACCOUNTS === "1",
    /** DEV_LOGIN=1 이고 운영(production)이 아닐 때만 */
    devLogin: ready && env.DEV_LOGIN === "1" && env.NODE_ENV !== "production",
    providers: ([
      { id: "google", name: "Google", enabled: Boolean(oauth && env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()) },
      { id: "naver", name: "네이버", enabled: Boolean(oauth && env.NAVER_CLIENT_ID?.trim() && env.NAVER_CLIENT_SECRET?.trim()) },
    ] satisfies { id: AuthProviderId; name: string; enabled: boolean }[]),
  };
}

// 쿠키는 포트로 격리되지 않습니다. 다른 로컬 프로필 주소에서 읽거나 갱신하지 않습니다.
export function acceptsAuthHost(host: string | null, config = getAuthConfiguration()): boolean {
  return !config.localAccounts || Boolean(config.origin && host === new URL(config.origin).host);
}

/** NextAuth 세션(JWT) 수명. 앱 셸 로그인 교환(app/api/auth/app-exchange)이 같은 값으로 쿠키를 만듭니다. */
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

/** NextAuth v4 기본 세션 쿠키 이름: NEXTAUTH_URL 이 https 면 __Secure- 접두사 + Secure 속성 (core/lib/cookie.js defaultCookies) */
export function sessionCookieName(secure: boolean): string {
  return `${secure ? "__Secure-" : ""}next-auth.session-token`;
}

export type SessionIdentity = { id: string; name?: string | null; email?: string | null; image?: string | null };

/** 세션 JWT 에 넣는 클레임. jwt 콜백과 앱 셸 로그인 교환이 함께 써서 토큰 모양이 어긋나지 않게 합니다. */
export function sessionTokenClaims(user: SessionIdentity) {
  return { sub: user.id, userId: user.id, name: user.name || "예배팀원", email: user.email ?? null, picture: user.image ?? null };
}

async function getLocalStore() {
  const [{ getTeamRepository }, { localAccounts }] = await Promise.all([
    import("./server/teams"), import("./server/localAccounts"),
  ]);
  return localAccounts(getTeamRepository().database);
}

/** 로컬 서버는 기기마다 다른 로그인 기록을 둡니다. 이전 쿠키가 복원돼도 로그아웃한 기기는 다시 인증하지 않습니다. */
export async function issueSessionClaims(user: SessionIdentity, localAccountsEnabled: boolean) {
  const claims = sessionTokenClaims(user);
  if (!localAccountsEnabled) return claims;
  const localSessionId = (await getLocalStore()).issueSession(user.id, SESSION_MAX_AGE);
  return { ...claims, localSessionId };
}

/** Stable identity contract for team ownership. Email is deliberately excluded. */
export function providerUserId(provider: string, providerAccountId: string): string {
  if (!["google", "naver", DEV_PROVIDER_ID, LOCAL_PROVIDER_ID].includes(provider) || !providerAccountId?.trim()) throw new Error("Invalid OAuth account");
  return createHash("sha256").update(`${provider}:${providerAccountId}`, "utf8").digest("hex");
}

export function createAuthOptions(env: AuthEnvironment = process.env): NextAuthOptions {
  const config = getAuthConfiguration(env);
  const enabled = new Set<string>(config.providers.filter((provider) => provider.enabled).map((provider) => provider.id));
  if (config.devLogin) enabled.add(DEV_PROVIDER_ID);
  if (config.localAccounts) enabled.add(LOCAL_PROVIDER_ID);
  return {
    secret: env.NEXTAUTH_SECRET,
    session: { strategy: "jwt", maxAge: SESSION_MAX_AGE },
    providers: [
      ...(enabled.has("google") ? [GoogleProvider({
        clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!,
        allowDangerousEmailAccountLinking: false,
      })] : []),
      ...(enabled.has("naver") ? [NaverProvider({
        clientId: env.NAVER_CLIENT_ID!, clientSecret: env.NAVER_CLIENT_SECRET!,
        allowDangerousEmailAccountLinking: false,
      })] : []),
      ...(config.localAccounts ? [CredentialsProvider({
        id: LOCAL_PROVIDER_ID,
        name: "이 PC의 계정",
        credentials: {
          intent: { type: "hidden" }, username: { label: "아이디", type: "text" },
          password: { label: "비밀번호", type: "password" }, name: { label: "이름", type: "text" },
        },
        async authorize(credentials) {
          if (!credentials) return null;
          return (await getLocalStore()).authorize(credentials);
        },
      })] : []),
      ...(config.devLogin ? [CredentialsProvider({
        id: DEV_PROVIDER_ID,
        name: "개발용 로그인",
        credentials: { name: { label: "이름", type: "text" } },
        async authorize(credentials) {
          const name = String(credentials?.name ?? "").trim().slice(0, 40);
          return name ? { id: name, name, email: null, image: null } : null;
        },
      })] : []),
    ],
    pages: { signIn: "/login", error: "/login" },
    events: {
      async signOut({ token }) {
        if (config.localAccounts && typeof token?.localSessionId === "string" && typeof token.userId === "string") {
          (await getLocalStore()).revokeSession(token.localSessionId, token.userId);
        }
      },
    },
    callbacks: {
      async signIn({ account }) {
        return Boolean(account && enabled.has(account.provider) && account.providerAccountId?.trim());
      },
      async jwt({ token, account, user, trigger }) {
        // Never merge the untrusted `session` supplied to useSession().update().
        if (trigger !== "update" && account && user) {
          return issueSessionClaims({ id: providerUserId(account.provider, account.providerAccountId), name: user.name, email: user.email, image: user.image }, config.localAccounts);
        }
        if (config.localAccounts || token.localSessionId !== undefined) {
          if (!config.localAccounts || typeof token.localSessionId !== "string" || typeof token.userId !== "string" ||
            !(await getLocalStore()).isActiveSession(token.localSessionId, token.userId)) return {};
        }
        return token;
      },
      async session({ session, token }) {
        if (typeof token.userId !== "string" || !/^[a-f0-9]{64}$/.test(token.userId)) {
          return { ...session, user: undefined };
        }
        return {
          expires: session.expires,
          user: { id: token.userId, name: token.name || "예배팀원", email: token.email ?? null, image: token.picture ?? null },
        };
      },
      async redirect({ url, baseUrl }) {
        const origin = config.origin ?? new URL(baseUrl).origin;
        return `${origin}${safeLocalCallbackUrl(url, origin)}`;
      },
    },
    // OAuth error metadata can contain provider responses. Log codes only.
    logger: { error(code) { console.error(`[auth] ${code}`); }, warn(code) { console.warn(`[auth] ${code}`); }, debug() {} },
  };
}
