import Link from "next/link";
import { CHAIN_ID } from "@/lib/chain";
import { LOOKUP_RULE, REPORT_RULE, REQUESTS_PER_REPORT } from "@/lib/rate-limit";
import { OUTSIDE_POOL_MIN_PCT_OF_SUPPLY } from "@/lib/tools/token-check-parse";
import { LAUNCH_BEHAVIOR_CONFIG as LB, SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { LAUNCHPADS, LAUNCHPADS_NOT_CHECKED } from "@/lib/tools/launchpads";
import { makeT } from "@/lib/i18n/translate";
import { StaticPage } from "../../static-page";
import { CollapsibleSection } from "../section";
import Toc, { ExpandAll } from "../toc";
import { DOCS_TOC as EN_TOC } from "../docs";

// Docs in Spanish. The English version (../docs.tsx) is the source; every number is imported from the config.

const t = makeT("es");
const TOTAL_POINTS = SC.age.maxPoints + SC.activity.maxPoints + SC.balance.maxPoints;
const RULES = Object.values(LB.rules);
const CHECKED_PADS = LAUNCHPADS.map((p) => p.name).join(", ");
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`);

const TITLES: Record<(typeof EN_TOC)[number]["id"], string> = {
  "docs-start": "Primeros pasos",
  "docs-reading": "Cómo leer un informe",
  "docs-factors": "Factores de la puntuación",
  "docs-funding": "Financiación",
  "docs-launches": "Lanzamientos",
  "docs-token": "Revisar un token",
  "docs-behavior": "Comportamiento de lanzamiento",
  "docs-limits": "Limitaciones y señales faltantes",
  "docs-sources": "Fuentes de datos",
  "docs-glossary": "Glosario",
};
const TOC = EN_TOC.map((i) => ({ id: i.id, title: TITLES[i.id] }));
const title = (id: keyof typeof TITLES) => TITLES[id];

export default function DocsContent() {
  return (
    <StaticPage
      label="Documentación"
      title="Cómo usar Pion"
      intro="Una guía práctica para revisar una billetera y leer su informe."
      aside={<Toc items={TOC} label="Contenido de la documentación" extra={<ExpandAll />} />}
    >
      <CollapsibleSection id="docs-start" title={title("docs-start")} open>
        <p>
          Pega una dirección de billetera (0x seguido de 40 caracteres hexadecimales) en el buscador de la página de inicio y elige <strong>Revisar</strong>.
          El informe se abre en su propia página y se completa sección por sección, porque cada parte lee sus propios datos.
        </p>
        <p>
          Obtienes una puntuación de la billetera con sus factores, los datos básicos de la billetera, de dónde vino su primer ETH, los tokens que lanzó, cómo se
          comparan esos lanzamientos con los ordinarios y una lista de limitaciones y señales faltantes. Una sección marcada como <strong>Resultado parcial</strong>{" "}
          no pudo terminar en una sola solicitud; <strong>Revisar de nuevo para continuar</strong> sigue desde donde se detuvo.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-reading" title={title("docs-reading")}>
        <ul>
          <li>
            <strong>Resumen:</strong> la puntuación de la billetera y la etiqueta de comportamiento de lanzamiento, una al lado de la otra.
          </li>
          <li>
            <strong>Anillo de puntuación:</strong> la puntuación de la billetera sobre {TOTAL_POINTS}, la suma de los puntos de los factores de abajo.
          </li>
          <li>
            <strong>Nivel:</strong> el rango de la puntuación, de arriba abajo: {list(SC.bands.map((b) => `${t(b.band)} (${b.min} o más)`))}. Una billetera
            demasiado nueva o que ha enviado muy pocas transacciones conserva su puntuación, pero recibe el nivel &ldquo;historial insuficiente&rdquo;; un
            contrato inteligente es &ldquo;no es una billetera&rdquo;; una billetera cuya antigüedad no se puede leer es &ldquo;datos insuficientes&rdquo;.
          </li>
          <li>
            <strong>Confianza:</strong> cuánto se puede confiar en el resultado, según los datos que lo respaldan. Se indica en cada resultado.
          </li>
          <li>
            <strong>Marca:</strong> una nota breve sobre un patrón destacable, como &ldquo;desplegador en serie&rdquo; o &ldquo;probablemente
            automatizada&rdquo;, con el motivo. Una marca describe actividad; no es un juicio.
          </li>
        </ul>
      </CollapsibleSection>

      <CollapsibleSection id="docs-factors" title={title("docs-factors")}>
        <div className="factor-table">
          <div>
            <p className="factor-name">Antigüedad de la billetera</p>
            <p className="mono muted">hasta {SC.age.maxPoints} puntos</p>
            <p>
              Días desde que la billetera envió su primera transacción. La primera semana es la que más cuenta; los puntos se estabilizan en billeteras más
              antiguas. La antigüedad es la señal más fuerte, porque una billetera no puede fingir que existe desde hace semanas.
            </p>
          </div>
          <div>
            <p className="factor-name">Actividad (días activos)</p>
            <p className="mono muted">hasta {SC.activity.maxPoints} puntos</p>
            <p>
              El número de días UTC distintos con al menos una transacción enviada, no el número de transacciones, así que una ráfaga de actividad en una tarde
              sigue siendo un día. Los puntos de actividad están limitados por la antigüedad: los puntos completos requieren una billetera de al menos{" "}
              {SC.activity.fullActivityAgeDays} días.
            </p>
          </div>
          <div>
            <p className="factor-name">Saldo de ETH</p>
            <p className="mono muted">hasta {SC.balance.maxPoints} puntos</p>
            <p>
              El saldo actual del token nativo. Tiene poco peso: un saldo dice poco sobre la intención. Un saldo casi nulo no suma puntos, pero nunca los
              resta, porque las billeteras con mucho tiempo de uso a menudo se vacían después.
            </p>
          </div>
        </div>
        <p className="small muted">
          Las marcas no suman puntos. Una marca &ldquo;probablemente automatizada&rdquo; (unas {SC.automation.likelyAutomatedPerDay} o más transacciones
          enviadas por día) limita la puntuación al máximo del nivel &ldquo;{t(SC.automation.capAtBand)}&rdquo;; &ldquo;desplegador en serie&rdquo; significa al
          menos {SC.deployments.serialMinCount} contratos creados recientemente, a {SC.deployments.serialMinPerDay} o más por día.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-funding" title={title("docs-funding")}>
        <p>
          De dónde vino el primer ETH de la billetera: la dirección del primer financiador, el importe y la hora, si el financiador es un contrato o una
          billetera, y a cuántas direcciones ha enviado ETH ese financiador. Un financiador que envía a muchísimas direcciones suele ser un servicio compartido,
          como un exchange o un puente, y dice poco sobre quién controla la billetera. El informe también da un paso más atrás: quién financió al financiador.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-launches" title={title("docs-launches")}>
        <p>
          Los tokens que la billetera lanzó en los launchpads que revisa Pion ({CHECKED_PADS}). Para cada lanzamiento: cuándo ocurrió, cuánto del suministro
          compró el creador en la transacción de lanzamiento, qué hizo después con él, los holders, los primeros compradores y sus vínculos con el creador, y
          qué pasó con el precio tras el lanzamiento. Los lanzamientos en {list(LAUNCHPADS_NOT_CHECKED)} aún no se revisan.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-token" title={title("docs-token")}>
        <p>
          Escribe la dirección de un token en el buscador (acepta billeteras y tokens), o abre <Link href="/token">Revisar un token</Link>. Pion comprueba si
          la dirección es un contrato y si su primera transferencia es un lanzamiento en {CHECKED_PADS}; si no lo es, lo indica y enlaza al informe de billetera
          de esa dirección.
        </p>
        <ul>
          <li>
            <strong>Datos del token:</strong> nombre, símbolo, decimales, suministro total, hora y bloque de lanzamiento, la transacción de lanzamiento y el
            creador, con un enlace al informe de billetera del creador.
          </li>
          <li>
            <strong>Actividad de transferencias:</strong> el número de transferencias y de direcciones distintas que enviaron o recibieron el token, por
            hora durante las primeras 72 horas tras el lanzamiento y por día.
          </li>
          <li>
            <strong>Holders:</strong> los mayores saldos con su parte del suministro, el número de direcciones con saldo distinto de cero, y cuánto del
            suministro fuera del pool tienen los 10 mayores holders, junto con su parte del suministro total. El pool de Uniswap v4, el router de Pons, los
            routers de Uniswap y las direcciones cero y de quema se etiquetan y quedan fuera de estas cifras. Cuando menos del {OUTSIDE_POOL_MIN_PCT_OF_SUPPLY}%
            del suministro está fuera del pool, el informe indica cuánto hay fuera en lugar de la parte de los 10 mayores, porque una parte de una cantidad
            muy pequeña dice poco.
          </li>
        </ul>
        <p>
          Los saldos se reconstruyen a partir de cada transferencia desde el lanzamiento y luego se comparan con los saldos que el contrato del token informa
          en el mismo bloque. Un token con muchas transferencias se lee por pasos: el informe se marca entonces como <em>parcial</em>, indica hasta qué bloque
          llegan las cifras y omite la cifra de concentración hasta haber leído todas las transferencias. Lo mismo ocurre cuando la comprobación no coincide.
        </p>
        <p>
          Un informe de token no muestra precio y no es una valoración del token. Una dirección no es una persona: una persona puede usar muchas direcciones, y
          una dirección puede custodiar para muchas personas.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-behavior" title={title("docs-behavior")}>
        <p>
          El comportamiento de lanzamiento compara los {LB.creator.recentLaunches} lanzamientos más recientes de la billetera (los que tienen al menos una
          hora) con lanzamientos ordinarios. Pion revisa {RULES.length} patrones, cada uno poco común entre los lanzamientos ordinarios:
        </p>
        <ul>
          {RULES.map((r) => (
            <li key={r.label}>
              {t(r.label)}: por encima del {r.thresholdPct}% del suministro.
            </li>
          ))}
        </ul>
        <p>
          Un patrón cuenta para la billetera cuando se repite en al menos el {LB.creator.repeatsWhenShareAtLeastPct}% de los lanzamientos revisados. El resultado
          es una de estas etiquetas:
        </p>
        <ul>
          <li>
            <strong>{t(LB.labels[2].label)}:</strong> ningún patrón se repite lo suficiente para contar. No significa que los lanzamientos fueran buenos, solo
            que ninguno de estos patrones destacó.
          </li>
          <li>
            <strong>{t(LB.labels[1].label)}:</strong> al menos un patrón se repite en los lanzamientos de la billetera.
          </li>
          <li>
            <strong>{t(LB.labels[0].label)}:</strong> más de un patrón se repite en los lanzamientos de la billetera.
          </li>
        </ul>
        <p className="small muted">Inusual significa poco común comparado con lanzamientos ordinarios. No es un juicio de intenciones.</p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-limits" title={title("docs-limits")}>
        <ul>
          <li>Pion solo ve Robinhood Chain: no otras cadenas, no la identidad fuera de la cadena y nunca la intención de nadie.</li>
          <li>El historial puede estar incompleto: las fuentes de datos tienen límites, y las billeteras o tokens con mucha actividad se leen por partes.</li>
          <li>
            La confianza tiene un tope. La confianza de la puntuación es como máximo &ldquo;{t(SC.maxConfidenceWhileMissing)}&rdquo; mientras falten señales, y el
            comportamiento de lanzamiento nunca se califica como alto: sus umbrales vienen de un único estudio pequeño y aún no hay datos de resultados.
          </li>
          <li>Cada informe enumera las limitaciones de cada sección y las señales que no pudo comprobar.</li>
          <li>
            Leer la cadena lleva tiempo y tiene un coste, así que cada visitante puede abrir unos {REPORT_RULE.perWindow / REQUESTS_PER_REPORT} informes y
            hacer unas {LOOKUP_RULE.perWindow} búsquedas cada {Math.round(REPORT_RULE.windowMs / 60_000)} minutos, con margen para algunas a la vez. Pasado
            eso, Pion te pide esperar un minuto. Las respuestas que salen de la caché no cuentan.
          </li>
        </ul>
      </CollapsibleSection>

      <CollapsibleSection id="docs-sources" title={title("docs-sources")}>
        <p>
          Todo proviene de datos públicos de Robinhood Chain (ID de cadena {CHAIN_ID}, token nativo ETH), leídos a través de un proveedor RPC y su índice de
          transferencias. Los lanzamientos se leen de las propias transacciones de lanzamiento en {CHECKED_PADS}. Un servicio de indexación opcional puede
          añadir tipos de transacción cuando está configurado; los informes funcionan sin él. La página de <Link href="/method">Método</Link> tiene los detalles.
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-glossary" title={title("docs-glossary")}>
        <dl className="glossary">
          <div>
            <dt>Nivel</dt>
            <dd>El rango en el que cae la puntuación de una billetera, como &ldquo;neutral&rdquo; o &ldquo;precaución&rdquo;.</dd>
          </div>
          <div>
            <dt>Confianza</dt>
            <dd>Cuánto se puede confiar en un resultado, según los datos que lo respaldan. Nunca se presenta como certeza.</dd>
          </div>
          <div>
            <dt>Marca</dt>
            <dd>Una nota breve sobre un patrón destacable en la actividad de la billetera, con su motivo.</dd>
          </div>
          <div>
            <dt>Día activo</dt>
            <dd>Un día natural UTC en el que la billetera envió al menos una transacción.</dd>
          </div>
          <div>
            <dt>Inusual</dt>
            <dd>Poco común comparado con lanzamientos ordinarios. No es un juicio de intenciones.</dd>
          </div>
          <div>
            <dt>Prueba prospectiva</dt>
            <dd>
              Una prueba pública de las reglas de comportamiento de lanzamiento: las evaluaciones se registran antes de conocer los resultados y se miden
              después. Consulta <Link href="/forward-test">Prueba prospectiva</Link>.
            </dd>
          </div>
        </dl>
      </CollapsibleSection>
    </StaticPage>
  );
}
