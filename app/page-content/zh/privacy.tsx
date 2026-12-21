import { BLOCK_MS, MAX_FAILURES } from "@/lib/auth/throttle";
import { SESSION_COOKIE, SESSION_TTL_SECONDS } from "@/lib/auth/session";
import { LANG_COOKIE } from "@/lib/i18n/config";
import { HOLDER_COOKIE, HOLDER_NONCE_COOKIE, HOLDER_TTL_SECONDS } from "@/lib/holder/cookie";
import { pionLaunched } from "@/lib/holder/launched";
import { ENTRY_LIFETIME_MS } from "@/lib/rate-limit";
import { SECURITY_HEADERS } from "@/lib/security-headers";
import { CONTACT_EMAIL, LAST_UPDATED } from "@/lib/site";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { StaticPage } from "../../static-page";
import { LastUpdated, localDate, SubSection, TranslationNote } from "../section";

// Privacy in Chinese, for reference. The English version (../privacy.tsx) is the source and the one that applies;
// names, lifetimes and limits are imported from the same modules.

const sessionDays = Math.round(SESSION_TTL_SECONDS / 86_400);
const blockMinutes = Math.round(BLOCK_MS / 60_000);
const counterMinutes = Math.round(ENTRY_LIFETIME_MS / 60_000);
const referrerPolicy = SECURITY_HEADERS.find((h) => h.key === "Referrer-Policy")?.value;

export default function PrivacyContent() {
  return (
    <StaticPage
      label="隐私"
      title="隐私"
      intro="这是对本网站如何运作的简明说明。"
      meta={
        <>
          <LastUpdated date={localDate(LAST_UPDATED, "zh-CN")} label="最后更新" />
          <TranslationNote>本页为中文翻译，仅供参考。如有不一致，以英文版本为准。</TranslationNote>
        </>
      }
    >
      <SubSection title="Pion 收集什么">
        <ul>
          <li>
            <strong>你提交的钱包地址。</strong>用于读取该钱包的公开数据。钱包地址以及 Pion 显示的关于它们的一切都是公开的链上数据，任何人都可以读取。
          </li>
          <li>
            <strong>发给 Telegram 机器人的消息。</strong>如果你使用 Pion 的私人 Telegram 机器人，服务器会按 Telegram 的传递方式收到你的消息、你的 Telegram 用户 ID 和聊天 ID。读取文本是为了回复你，用户 ID 用于检查你是否可以使用该机器人，并限制你每分钟的查询次数。
          </li>
          <li>
            <strong>标准请求数据。</strong>和任何网站一样，服务器会收到你的 IP 地址、所请求的页面、时间以及浏览器的用户代理。
          </li>
        </ul>
      </SubSection>

      <SubSection title="Pion 不收集什么">
        <p>
          没有账户、姓名、电子邮件地址、{pionLaunched() ? "除非你主动选择，否则不连接钱包" : "钱包连接"}、追踪 Cookie、广告和分析工具。指向其他网站的链接不携带来源信息（本网站发送 <code>Referrer-Policy: {referrerPolicy}</code>）。
        </p>
      </SubSection>

      <SubSection title="Cookie 和浏览器存储">
        <ul>
          <li>
            <strong>
              会话 Cookie <code>{SESSION_COOKIE}</code>。
            </strong>
            只有在你登录 Pion 的私人版本时才会设置。它只证明你输入了共享密码，不包含其他内容：只有一个过期时间和一个签名，没有个人数据。它是 httpOnly（页面脚本无法读取），只通过安全连接发送，仅限本网站（SameSite=Lax），并在 {sessionDays}{" "}
            天后或你选择<strong>退出登录</strong>时失效。
          </li>
          <li>
            <strong>
              主题选择 <code>{THEME_STORAGE_KEY}</code>。
            </strong>
            当你在白天和夜间模式之间切换时，以“day”或“night”保存在浏览器的本地存储中。它从不离开你的浏览器。
          </li>
          <li>
            <strong>
              语言选择 <code>{LANG_COOKIE}</code>。
            </strong>
            当你在设置中选择语言时设置，值为“en”、“zh”或“es”，保留一年。它只发送给本网站，以便页面以该语言显示，不包含其他内容。
          </li>
          {pionLaunched() && (
            <li>
              <strong>
                PION 持有者 Cookie <code>{HOLDER_COOKIE}</code> 和 <code>{HOLDER_NONCE_COOKIE}</code>。
              </strong>
              只有在你选择“连接钱包”时才会设置。第一个在你签名期间保存一个一次性代码，有效五分钟。第二个保存你的公开钱包地址、PION 等级和余额，以及余额的读取时间，并由本网站签名；有效期为 {HOLDER_TTL_SECONDS / 86400} 天，或直到你选择<strong>断开连接</strong>。两者都是 httpOnly，只发送给本网站。Pion 从不接触你的私钥，也从不要求交易。如果你从钱包面板打开 Pion 机器人，机器人会保存你的 Telegram 用户 ID、该钱包地址及其最近一次 PION 读数，最长保留至最后一次使用后 30 天；<code>/unlink</code> 会立即删除。如果你关注钱包（关注列表），Pion 会把被关注的地址与你的钱包地址一起保存，并记录每个被关注钱包最近一次在 Pons 发币的时间，直到你将其移除。
            </li>
          )}
        </ul>
      </SubSection>

      <SubSection title="服务器保存什么，保存多久">
        <ul>
          <li>
            <strong>缓存的链上事实。</strong>为了避免重复读取相同的数据，服务器会保存它读取过的公开事实，例如钱包的第一笔交易、第一个资助者、代币的发行及其早期买家。它们按钱包或代币地址保存，不会过期，因为这些事实不会改变。在托管网站上，它们存放在服务器实例的临时存储中，实例重启时就会消失。
          </li>
          <li>
            <strong>网络数据和最新发行。</strong>首页上的状态栏、统计卡片和发行列表来自公开的网络数据，服务器最多每隔几分钟为所有访客统一读取一次，并保存在内存中。不涉及任何访客数据。
          </li>
          <li>
            <strong>内存中的短期结果，</strong>例如钱包的活跃天数，会在几分钟内重复使用，然后丢弃。
          </li>
          <li>
            <strong>失败的登录。</strong>登录失败 {MAX_FAILURES} 次后，相关 IP 地址会在内存中保留 {blockMinutes} 分钟，以减缓猜测。它不会写入磁盘。
          </li>
          <li>
            <strong>短期请求计数器。</strong>为了让每个人都能快速看到报告，服务器会统计每位访客在最近几分钟内请求了多少报告和搜索。计数器以你的会话 Cookie 和 IP 地址的哈希形式为键，从不使用原始值。它保存在本网站自己的数据库中（无法连接时，保存在应答的服务器实例的内存中）：不记录日志，不共享，并且最迟在你最后一次请求后 {counterMinutes}{" "}
            分钟删除。不读取链上数据、直接从缓存提供的回答不计入。本网站还会保存每天所有访客合计使用了多少链上数据的总数，其中不包含任何访客的信息。
          </li>
          <li>
            <strong>Telegram 机器人的记忆。</strong>机器人只在应答的服务器实例的内存中，按 Telegram 用户 ID 保存你最近查询的时间（用于每分钟限制），并把最近消息的编号保存 10 分钟（这样 Telegram 重复送达的消息只会回复一次）。不写入磁盘，实例重启后全部消失。回复之后不保留消息文本。
          </li>
          <li>
            <strong>日志。</strong>Pion 本身不写请求日志，也不保存被查询地址的列表。它写入的唯一信息是缓存文件无法读取或保存时的简短警告（不含地址），以及 Telegram 机器人的简短状态行（查询开始、完成或失败，以及耗时），不含消息文本、Telegram ID 或地址。托管服务商会保留其自己的标准服务器日志。
          </li>
        </ul>
      </SubSection>

      <SubSection title="第三方">
        <ul>
          <li>
            <strong>区块链数据提供商（RPC）。</strong>为了读取一个钱包，Pion 会把所需的查询（包括钱包和代币地址）发送给它的 RPC 提供商。
          </li>
          <li>
            <strong>一个可选的索引服务。</strong>配置后，钱包地址也会发送给它，以读取交易类型。
          </li>
          <li>
            <strong>托管服务商。</strong>它处理每个请求以运行本网站，并保留标准的服务器日志。
          </li>
          <li>
            <strong>Telegram。</strong>如果你使用机器人，Telegram 会传递对话并看到其中的全部内容，适用其自己的隐私政策。
          </li>
        </ul>
        <p>不出售任何数据，也不为广告共享任何数据。</p>
      </SubSection>

      <SubSection title="你的选择">
        <ul>
          <li>选择退出登录可删除会话 Cookie；在浏览器中清除本网站的 Cookie 可同时删除会话 Cookie 和语言选择。</li>
          <li>在浏览器中清除本网站的数据，即可删除保存的主题。</li>
          <li>只提交你愿意通过上述服务商进行查询的地址。</li>
        </ul>
      </SubSection>

      {CONTACT_EMAIL && (
        <SubSection title="联系方式">
          <p>
            隐私相关问题：<a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </p>
        </SubSection>
      )}
    </StaticPage>
  );
}
