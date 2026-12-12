import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { getViewer } from "@/lib/server/viewer";
import SignOutButton from "./SignOutButton";
import AccountDetails from "./AccountDetails";
import styles from "./AuthControls.module.css";

/** Server component: render in a server layout, or pass as a slot to a client layout. */
export default async function AccountMenu() {
  const user = (await getViewer())?.user;
  if (!user) return <Link href="/login" className={styles.loginLink}>로그인</Link>;
  return <AccountDetails className={styles.account}>
    <summary aria-label={`${user.name} 계정 메뉴`}>
      <span className={styles.avatar} aria-hidden="true" data-initial={Array.from(user.name)[0]} />
      <span className={styles.name}>{user.name}</span><ChevronDown size={14} aria-hidden="true" />
    </summary>
    <div className={styles.panel}>
      <p><strong>{user.name}</strong></p>
      {user.email ? <p>{user.email}</p> : null}
      <Link href="/dashboard/team">팀 · 초대 관리</Link>
      <SignOutButton />
    </div>
  </AccountDetails>;
}
