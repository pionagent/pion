import Link from "next/link";
import { pionLaunched } from "@/lib/holder/launched";
import type { ReactNode } from "react";
import { CHAIN_ID } from "@/lib/chain";
import { SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { LOOKUP_RULE, REPORT_RULE, REQUESTS_PER_REPORT } from "@/lib/rate-limit";
import { LAUNCHPADS, LAUNCHPADS_NOT_CHECKED } from "@/lib/tools/launchpads";
import { makeT } from "@/lib/i18n/translate";
import { StaticPage } from "../../static-page";
import { FaqGroups } from "../faq";

// FAQ in Spanish. The English version (../faq.tsx) is the source; numbers come from the config.

const t = makeT("es");
const pads = LAUNCHPADS.map((p) => p.name).join(", ");

const GROUPS: { title: string; items: { q: string; a: ReactNode }[] }[] = [
  {
    title: "Lo básico",
    items: [
      {
        q: "¿Qué es Pion?",
        a: (
          <>
            Una herramienta independiente y de solo lectura que lee datos públicos de Robinhood Chain y explica lo que encuentra sobre una billetera y los
            tokens que lanzó. Consulta <Link href="/about">Acerca de</Link> y la <Link href="/docs">documentación</Link>.
          </>
        ),
      },
      {
        q: "¿Pion firma o envía transacciones?",
        a: "No. Pion solo lee datos públicos de la cadena. Nunca firma ni envía transacciones y nunca custodia fondos.",
      },
      {
        q: "¿Pion necesita mi clave privada o conectar mi billetera?",
        a: pionLaunched()
          ? "No. Solo pegas una dirección pública. Conectar una billetera es opcional: quienes tienen PION pueden firmar un mensaje gratuito para obtener más informes. Pion nunca pide claves privadas, frases semilla, transacciones ni aprobaciones."
          : "No. Solo pegas una dirección pública. Pion nunca pide claves privadas, frases semilla ni conectar una billetera.",
      },
      { q: "¿Hay un token o una cuenta?", a: pionLaunched() ? (
          <>
            Hay un token, PION. Su única dirección oficial está en la página <Link href="/pion">Token PION</Link>. No hay cuentas de usuario.
          </>
        ) : (
          "No. Pion no tiene token ni cuentas de usuario."
        ) },
    ],
  },
  {
    title: "Cómo leer los resultados",
    items: [
      {
        q: "¿Qué significa la puntuación?",
        a: (
          <>
            Suma factores sencillos: antigüedad de la billetera (hasta {SC.age.maxPoints} puntos), actividad en días activos (hasta {SC.activity.maxPoints})
            y saldo de ETH (hasta {SC.balance.maxPoints}). Describe el historial de la billetera, no a la persona detrás. <Link href="/docs#docs-factors">Factores de la puntuación</Link>{" "}
            explica cada uno.
          </>
        ),
      },
      {
        q: "¿Por qué la confianza suele ser baja?",
        a: (
          <>
            Robinhood Chain es una red joven, así que muchas billeteras tienen poco historial y algunas señales aún no están disponibles. La confianza de la
            puntuación es como máximo &ldquo;{t(SC.maxConfidenceWhileMissing)}&rdquo; mientras falten señales, y menor cuando los datos son escasos o parciales.
          </>
        ),
      },
      {
        q: "¿Qué significa “inusual”?",
        a: (
          <>
            Poco común comparado con lanzamientos ordinarios. Describe con qué frecuencia aparece un patrón, no la intención de nadie. Consulta el{" "}
            <Link href="/disclaimer">Aviso legal</Link>.
          </>
        ),
      },
      {
        q: "¿“No se observan patrones inusuales” significa que un lanzamiento es seguro?",
        a: "No. Solo significa que ninguno de los patrones revisados destacó en los lanzamientos que Pion pudo medir. No dice nada de lo que pasará después y no es una recomendación.",
      },
      {
        q: "¿Qué es una marca, como “desplegador en serie”?",
        a: (
          <>
            Una nota breve sobre un patrón destacable en la actividad de la billetera, con su motivo. &ldquo;Desplegador en serie&rdquo; significa al menos{" "}
            {SC.deployments.serialMinCount} contratos creados recientemente, a {SC.deployments.serialMinPerDay} o más por día. Una marca describe actividad;
            no es un juicio.
          </>
        ),
      },
    ],
  },
  {
    title: "Tokens",
    items: [
      {
        q: "¿Qué muestra un informe de token?",
        a: (
          <>
            Para un token lanzado en {pads}: sus datos básicos y su creador, sus transferencias y direcciones distintas a lo largo del tiempo, y sus mayores
            holders, con la parte del suministro fuera del pool que tienen los 10 mayores y su parte del suministro total. Cuando casi todo el suministro
            sigue en el pool, indica cuánto hay fuera. Más detalles en la <Link href="/docs#docs-token">documentación</Link>.
          </>
        ),
      },
      {
        q: "¿Un informe de token muestra un precio o una calificación?",
        a: "No. Enumera hechos reconstruidos a partir de las transferencias del token. No muestra precio y no es una valoración del token.",
      },
      {
        q: "¿Por qué un informe de token aparece como parcial?",
        a: "Un token con muchas transferencias se lee por pasos, así que las cifras llegan hasta un bloque que el informe indica; volver a consultar continúa desde ahí. Un informe también es parcial cuando los saldos leídos del contrato del token no coinciden con los reconstruidos. La cifra de concentración solo se muestra en un informe completo.",
      },
    ],
  },
  {
    title: "Datos y privacidad",
    items: [
      {
        q: "¿Qué redes y launchpads se cubren?",
        a: `Solo Robinhood Chain (ID de cadena ${CHAIN_ID}). Los lanzamientos se revisan en ${pads}; ${LAUNCHPADS_NOT_CHECKED.join(", ")} aún no se revisan.`,
      },
      {
        q: "¿Qué tan actuales son los datos?",
        a: "Se leen de la cadena cuando abres un informe. Los hechos que no pueden cambiar, como la primera transacción de una billetera, se guardan en caché; algunos resultados se reutilizan durante unos minutos, y una sección puede ir con retraso si una fuente de datos es lenta o no está disponible.",
      },
      {
        q: "¿Por qué Pion me pide esperar un minuto?",
        a: `Cada informe lee la cadena, así que cada visitante puede abrir unos ${REPORT_RULE.perWindow / REQUESTS_PER_REPORT} informes y hacer unas ${LOOKUP_RULE.perWindow} búsquedas cada ${Math.round(REPORT_RULE.windowMs / 60_000)} minutos. Pasado eso, Pion te pide esperar un minuto y volver a intentarlo. El contador dura poco, se guarda solo en memoria y usa valores con hash; consulta Privacidad.`,
      },
      {
        q: "¿Pion guarda las direcciones que consulto?",
        a: (
          <>
            Pion no guarda ninguna lista de quién consultó qué y no tiene cuentas. Para ahorrar trabajo, el servidor guarda en caché los hechos públicos que leyó
            sobre billeteras y tokens, usando sus direcciones como clave. Los detalles están en <Link href="/privacy">Privacidad</Link>.
          </>
        ),
      },
    ],
  },
  {
    title: "Límites",
    items: [
      {
        q: "¿Por qué una billetera puede mostrar “historial insuficiente”?",
        a: `Una billetera con menos de ${SC.insufficientHistory.minAgeDays} día, o con menos de ${SC.insufficientHistory.minTransactions} transacciones enviadas en toda su vida, tiene muy poco historial para juzgarla. Conserva su puntuación, pero el nivel lo indica. Ser nueva no es por sí solo una señal negativa.`,
      },
      {
        q: "¿Qué es la prueba prospectiva?",
        a: (
          <>
            Una prueba pública de las reglas de comportamiento de lanzamiento: las evaluaciones se registran antes de conocer los resultados y se miden después
            con métricas elegidas de antemano. Consulta <Link href="/forward-test">Prueba prospectiva</Link>.
          </>
        ),
      },
    ],
  },
];

export default function FaqContent() {
  return (
    <StaticPage label="Preguntas frecuentes" title="Preguntas frecuentes" intro="Respuestas breves. La documentación y la página de Método tienen los detalles.">
      <FaqGroups groups={GROUPS} />
    </StaticPage>
  );
}
