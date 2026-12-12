"use client";

import { useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { LOCAL_LOGIN_ID, LOCAL_PASSWORD_MAX, LOCAL_PASSWORD_MIN, LOCAL_PROVIDER_ID } from "@/lib/authIds";
import styles from "./AuthControls.module.css";

export default function LocalAccountForm({ callbackUrl }: { callbackUrl: string }) {
  const [register, setRegister] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();
    setError("");
    if (register && !name) return setError("팀원에게 보일 이름을 입력해 주세요.");
    if (!password.trim()) return setError("비밀번호를 입력해 주세요.");
    if (register && password !== form.get("repeat")) return setError("두 비밀번호가 일치하지 않습니다.");
    setPending(true);
    try {
      const response = await signIn(LOCAL_PROVIDER_ID, {
        intent: register ? "register" : "login", username, password, name, callbackUrl: "/dashboard", redirect: false,
      });
      if (response?.ok && !response.error && response.url) {
        // The server already normalized this local path, including any invite or deep link.
        window.location.assign(callbackUrl);
        return;
      }
      setError(register
        ? "계정을 만들지 못했습니다. 다른 아이디를 사용하거나 잠시 후 다시 시도해 주세요."
        : "아이디와 비밀번호를 확인해 주세요. 여러 번 시도했다면 1분 후 다시 시도해 주세요.");
    } catch {
      setError("서버에 연결할 수 없습니다. PC와의 연결을 확인한 뒤 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  return <form className={styles.localForm} method="post" onSubmit={submit} aria-busy={pending}>
    <noscript>로그인하려면 자바스크립트를 켜 주세요.</noscript>
    {register && <label>팀원에게 보일 이름
      <input className={styles.devInput} name="name" autoComplete="name" maxLength={40} required />
    </label>}
    <label>아이디
      <input aria-label="아이디" className={styles.devInput} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
        required pattern={LOCAL_LOGIN_ID} title="영문, 숫자, 밑줄로 3~32자" maxLength={32} aria-describedby={register ? "local-id-hint" : undefined} />
    </label>
    {register && <p className={styles.hint} id="local-id-hint">영문, 숫자, 밑줄을 조합해 3~32자로 입력하세요.</p>}
    <label>비밀번호
      <input className={styles.devInput} type="password" name="password" autoComplete={register ? "new-password" : "current-password"}
        required minLength={LOCAL_PASSWORD_MIN} maxLength={LOCAL_PASSWORD_MAX} placeholder={register ? `${LOCAL_PASSWORD_MIN}자 이상` : undefined} />
    </label>
    {register && <label>비밀번호 확인
      <input className={styles.devInput} type="password" name="repeat" autoComplete="new-password" required maxLength={LOCAL_PASSWORD_MAX} />
    </label>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    <button type="submit" className={`${styles.button} ${styles.devButton}`} disabled={pending}>
      {pending ? "확인 중…" : register ? "계정 만들고 시작하기" : "로그인"}
    </button>
    <button type="button" className={styles.accountMode} disabled={pending} onClick={(event) => {
      event.currentTarget.form?.reset();
      setError("");
      setRegister(!register);
    }}>{register ? "기존 계정으로 로그인" : "이 PC에서 새 계정 만들기"}</button>
  </form>;
}
