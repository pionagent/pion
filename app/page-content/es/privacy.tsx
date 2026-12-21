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

// Privacy in Spanish, for reference. The English version (../privacy.tsx) is the source and the one that applies;
// names, lifetimes and limits are imported from the same modules.

const sessionDays = Math.round(SESSION_TTL_SECONDS / 86_400);
const blockMinutes = Math.round(BLOCK_MS / 60_000);
const counterMinutes = Math.round(ENTRY_LIFETIME_MS / 60_000);
const referrerPolicy = SECURITY_HEADERS.find((h) => h.key === "Referrer-Policy")?.value;

export default function PrivacyContent() {
  return (
    <StaticPage
      label="Privacidad"
      title="Privacidad"
      intro="Este es un resumen en palabras sencillas de cómo funciona este sitio."
      meta={
        <>
          <LastUpdated date={localDate(LAST_UPDATED, "es-ES")} label="Última actualización" />
          <TranslationNote>Esta página es una traducción solo como referencia. Si hay alguna diferencia, prevalece la versión en inglés.</TranslationNote>
        </>
      }
    >
      <SubSection title="Qué recoge Pion">
        <ul>
          <li>
            <strong>Las direcciones de billetera que envías.</strong> Se usan para leer los datos públicos de esa billetera. Las direcciones de billetera y
            todo lo que Pion muestra sobre ellas son datos públicos de la cadena que cualquiera puede leer.
          </li>
          <li>
            <strong>Mensajes al bot de Telegram.</strong> Si usas el bot privado de Telegram de Pion, el servidor recibe tu mensaje, tu ID de usuario de
            Telegram y el ID del chat, tal como los entrega Telegram. El texto se lee para responderlo, y el ID de usuario se usa para comprobar que puedes
            usar el bot y para limitar cuántas consultas haces por minuto.
          </li>
          <li>
            <strong>Datos estándar de la solicitud.</strong> Como cualquier sitio web, el servidor recibe tu dirección IP, la página solicitada, la hora y el
            agente de usuario de tu navegador.
          </li>
        </ul>
      </SubSection>

      <SubSection title="Qué no recoge Pion">
        <p>
          Sin cuentas, sin nombres, sin direcciones de correo, {pionLaunched() ? "sin conexión de billetera salvo que tú la elijas" : "sin conexión de billeteras"}, sin cookies de rastreo, sin publicidad y sin analítica. Los
          enlaces a otros sitios no llevan información de referencia (el sitio envía <code>Referrer-Policy: {referrerPolicy}</code>).
        </p>
      </SubSection>

      <SubSection title="Cookies y almacenamiento del navegador">
        <ul>
          <li>
            <strong>
              Cookie de sesión <code>{SESSION_COOKIE}</code>.
            </strong>{" "}
            Solo se crea cuando inicias sesión en una copia privada de Pion. Demuestra que introdujiste la contraseña compartida y no contiene nada más: una
            hora de caducidad y una firma, sin datos personales. Es httpOnly (los scripts de la página no pueden leerla), solo se envía por conexiones
            seguras, está limitada a este sitio (SameSite=Lax) y caduca a los {sessionDays} días o cuando eliges <strong>Cerrar sesión</strong>.
          </li>
          <li>
            <strong>
              Tema elegido <code>{THEME_STORAGE_KEY}</code>.
            </strong>{" "}
            Se guarda en el almacenamiento local de tu navegador cuando cambias entre modo día y modo noche, como &ldquo;day&rdquo; o &ldquo;night&rdquo;.
            Nunca sale de tu navegador.
          </li>
          <li>
            <strong>
              Idioma elegido <code>{LANG_COOKIE}</code>.
            </strong>{" "}
            Se crea cuando eliges un idioma en Ajustes, como &ldquo;en&rdquo;, &ldquo;zh&rdquo; o &ldquo;es&rdquo;, y se guarda durante un año. Solo se
            envía a este sitio para que las páginas se muestren en ese idioma, y no contiene nada más.
          </li>
          {pionLaunched() && (
            <li>
              <strong>
                Cookies de holder de PION <code>{HOLDER_COOKIE}</code> y <code>{HOLDER_NONCE_COOKIE}</code>.
              </strong>{" "}
              Solo se crean si eliges Conectar billetera. La primera guarda un código de un solo uso durante cinco minutos mientras firmas. La segunda guarda
              tu dirección pública, tu nivel y saldo de PION y cuándo se leyó el saldo, firmados por el sitio; dura {HOLDER_TTL_SECONDS / 86400} días o hasta que eliges{" "}
              <strong>Desconectar</strong>. Ambas son httpOnly y solo se envían a este sitio. Pion nunca ve tu clave privada y nunca pide una transacción. Si abres el bot de Pion desde el panel de la billetera, el bot guarda tu ID de usuario de Telegram con esa dirección y su última lectura de PION hasta 30 días después del último uso; <code>/unlink</code> lo borra al momento. Si sigues billeteras (la lista de seguimiento), Pion guarda las direcciones seguidas junto con la dirección de tu billetera, y la hora del último lanzamiento en Pons de cada billetera seguida, hasta que las quites.
            </li>
          )}
        </ul>
      </SubSection>

      <SubSection title="Qué guarda el servidor y durante cuánto tiempo">
        <ul>
          <li>
            <strong>Datos de la cadena en caché.</strong> Para no leer los mismos datos dos veces, el servidor guarda hechos públicos que ya leyó, como la
            primera transacción de una billetera, su primer financiador, el lanzamiento de un token y sus primeros compradores. Se guardan por dirección de
            billetera o de token y no caducan, porque estos hechos no cambian. En el sitio alojado viven en el almacenamiento temporal de la instancia del
            servidor y desaparecen cuando se reinicia.
          </li>
          <li>
            <strong>Cifras de la red y los últimos lanzamientos.</strong> La barra de estado, las tarjetas de estadísticas y la lista de lanzamientos de la
            página de inicio salen de datos públicos de la red que el servidor lee como mucho una vez cada pocos minutos para todos los visitantes a la vez,
            y guarda en memoria. No intervienen datos de ningún visitante.
          </li>
          <li>
            <strong>Resultados de corta duración en memoria,</strong> como el número de días activos de una billetera, se reutilizan durante unos minutos y
            luego se descartan.
          </li>
          <li>
            <strong>Inicios de sesión fallidos.</strong> Tras {MAX_FAILURES} intentos fallidos, la dirección IP implicada se guarda en memoria durante{" "}
            {blockMinutes} minutos para frenar los intentos de adivinar. No se escribe en disco.
          </li>
          <li>
            <strong>Un contador de solicitudes de corta duración.</strong> Para que los informes vayan rápido para todos, el servidor cuenta cuántos informes
            y búsquedas pide cada visitante en los últimos minutos. El contador usa como clave una forma con hash de tu cookie de sesión y de tu dirección
            IP, nunca los valores originales. Se guarda en la propia base de datos del sitio (o, cuando no se puede acceder a ella, en la memoria de la
            instancia del servidor que respondió): no se registra ni se comparte, y se borra como muy tarde {counterMinutes} minutos después de tu última
            solicitud. Las respuestas servidas desde la caché sin leer la cadena no cuentan. El sitio también guarda un total por día de cuántos datos de la
            cadena usaron todos los visitantes juntos, sin nada sobre ningún visitante.
          </li>
          <li>
            <strong>La memoria del bot de Telegram.</strong> El bot guarda, solo en la memoria de la instancia del servidor que respondió, las horas de tus
            consultas recientes por ID de usuario de Telegram (para el límite por minuto) y los números de los mensajes recientes durante 10 minutos (para
            que un mensaje que Telegram entrega dos veces se responda una sola vez). Nada se escribe en disco, y todo desaparece cuando la instancia se
            reinicia. El texto del mensaje no se guarda después de la respuesta.
          </li>
          <li>
            <strong>Registros.</strong> Pion no escribe registros de solicitudes ni ninguna lista de direcciones consultadas. Los únicos mensajes que escribe
            son avisos breves cuando no se puede leer o guardar un archivo de caché, sin direcciones, y líneas de estado breves del bot de Telegram (una
            consulta empezó, terminó o falló, y cuánto tardó), sin texto de mensajes, IDs de Telegram ni direcciones. El proveedor de alojamiento guarda sus
            propios registros estándar del servidor.
          </li>
        </ul>
      </SubSection>

      <SubSection title="Terceros">
        <ul>
          <li>
            <strong>El proveedor de datos de la blockchain (RPC).</strong> Para leer una billetera, Pion envía las consultas que necesita, que incluyen las
            direcciones de billetera y de token, a su proveedor RPC.
          </li>
          <li>
            <strong>Un servicio de indexación opcional.</strong> Cuando está configurado, también se le envía la dirección de la billetera para leer los tipos
            de transacción.
          </li>
          <li>
            <strong>El proveedor de alojamiento.</strong> Procesa cada solicitud para que el sitio funcione y guarda registros estándar del servidor.
          </li>
          <li>
            <strong>Telegram.</strong> Si usas el bot, Telegram transporta la conversación y ve todo lo que contiene, según su propia política de
            privacidad.
          </li>
        </ul>
        <p>Nada se vende ni se comparte con fines publicitarios.</p>
      </SubSection>

      <SubSection title="Tus opciones">
        <ul>
          <li>
            Elige Cerrar sesión para eliminar la cookie de sesión, o borra las cookies de este sitio en tu navegador para eliminarla junto con el idioma
            elegido.
          </li>
          <li>Borra los datos de este sitio en tu navegador para eliminar el tema guardado.</li>
          <li>Envía solo direcciones que no te importe que se consulten a través de los proveedores mencionados.</li>
        </ul>
      </SubSection>

      {CONTACT_EMAIL && (
        <SubSection title="Contacto">
          <p>
            Preguntas sobre privacidad: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </p>
        </SubSection>
      )}
    </StaticPage>
  );
}
