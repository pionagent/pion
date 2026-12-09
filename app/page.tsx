import Image from "next/image";
import styles from "./page.module.css";
import StatusLine from "./status-line";

export default function Home() {
  return (
    <main className={styles.main}>
      <Image src="/pion-logo.svg" alt="Pion logo" width={96} height={138} priority unoptimized />
      <h1 className={styles.title}>Pion</h1>
      <p className={styles.tagline}>Wallet reputation for Elysium token launches</p>
      <StatusLine />
    </main>
  );
}
