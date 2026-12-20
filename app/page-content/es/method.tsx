import Link from "next/link";
import { LAUNCH_BEHAVIOR_CONFIG as LB, SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { makeT } from "@/lib/i18n/translate";
import { NEUTRAL_NOTE } from "@/lib/ui/strings";

// The Method page in Spanish. The English version (../method.tsx) is the source; numbers come from the config.

const t = makeT("es");

export default function MethodContent() {
  const r = LB.rules;
  const bands = SC.bands.map((b) => `${t(b.band)} (${b.min} o más)`).join(", ");
  return (
    <main className="page">
      <article className="panel prose">
        <h1>Cómo funciona Pion</h1>
        <p className="neutral-note">{t(NEUTRAL_NOTE)}</p>

        <h2>Fuentes de datos</h2>
        <ul>
          <li>
            <strong>RPC de Robinhood Chain</strong> (cadena 4663, token nativo ETH): saldos, número de transacciones, código de contratos, recibos de las
            transacciones de lanzamiento y el estado de cada curva de bonding de Pons, leídos directamente de la cadena.
          </li>
          <li>
            <strong>El índice de transferencias de Alchemy</strong> para Robinhood Chain (<code>alchemy_getAssetTransfers</code>): listas con todo el historial
            de transferencias de ETH y de tokens. Sirve para encontrar el primer financiador de una billetera, sus lanzamientos en Pons y los primeros
            compradores de cada token.
          </li>
          <li>
            <strong>El explorador de Robinhood Chain</strong> (robinhoodchain.blockscout.com, Blockscout): si el código fuente de un token está publicado allí,
            y los nombres de contratos publicados junto con el código fuente, que se muestran como etiquetas junto a un financiador o un holder. Solo se envían
            las direcciones del informe; no gasta créditos de Alchemy, y cuando el explorador no responde, el informe lo indica o no muestra ningún nombre.
          </li>
          <li>
            Los <strong>pools de Uniswap v2 y v3</strong> de un token se encuentran a partir de los eventos de creación de las fábricas oficiales de Uniswap,
            leídos mediante la API de logs del explorador. Se muestran como pools en el informe del token y no cuentan como holders.
          </li>
          <li>
            Las <strong>etiquetas de nombre</strong> vienen de una lista corta propia de Pion con contratos en los que ya se apoya (Uniswap v4, Pons,
            Multicall3) o de nombres de contratos publicados en el explorador, elegidos por quien publicó el código. Una dirección sin nombre es una
            dirección normal.
          </li>
          <li>
            Bitquery es opcional y por ahora está desactivado: todavía no cubre Robinhood Chain. Los informes lo llaman &quot;una fuente de datos
            opcional&quot; y funcionan sin él.
          </li>
          <li>No se adivina nada: cada número de un informe viene de estas fuentes a través de la propia API de Pion, y en modo de solo lectura.</li>
        </ul>

        <h2>Puntuación de la billetera (0 a 100)</h2>
        <ul>
          <li>
            <strong>Antigüedad</strong> (hasta {SC.age.maxPoints} puntos): tiempo desde la primera transacción enviada. La red principal pública de Robinhood
            Chain abrió en julio de 2026, así que la escala es corta a propósito; puntos completos a partir de {SC.age.curve.at(-1)?.[0]} días.
          </li>
          <li>
            <strong>Actividad</strong> (hasta {SC.activity.maxPoints} puntos): días distintos con una transacción enviada, no el número de transacciones, así
            que el volumen de una sola tarde no se puede inflar. Limitada por la antigüedad hasta que la billetera tiene {SC.activity.fullActivityAgeDays} días.
          </li>
          <li>
            <strong>Saldo</strong> (hasta {SC.balance.maxPoints} puntos): poco peso, porque un saldo dice poco sobre la intención.
          </li>
          <li>
            Las <strong>marcas</strong> no suman puntos: &quot;probablemente automatizada&quot; ({SC.automation.likelyAutomatedPerDay}+ transacciones al día)
            y &quot;desplegador en serie&quot; ({SC.deployments.serialMinCount}+ contratos o lanzamientos a {SC.deployments.serialMinPerDay}+ al día).
          </li>
          <li>
            Niveles: {bands}. Una billetera con menos de {SC.insufficientHistory.minAgeDays} día o con menos de {SC.insufficientHistory.minTransactions}{" "}
            transacciones enviadas tiene &quot;historial insuficiente&quot;: ser nueva no es prueba de nada.
          </li>
          <li>
            La confianza es como máximo media mientras estas señales no formen parte de la puntuación: {SC.missingSignals.map((s) => t(s)).join("; ")}.
          </li>
        </ul>

        <h2>Comportamiento de lanzamiento</h2>
        <p>
          Para una billetera que lanzó tokens en Pons, Pion revisa sus {LB.creator.recentLaunches} lanzamientos más recientes con más de una hora, usando los
          primeros 20 compradores dentro de la primera hora de cada lanzamiento. Los compara con lanzamientos ordinarios. Reglas (versión de reglas{" "}
          {LB.version}):
        </p>
        <ul>
          <li>
            <strong>{t(r.linkedToCreatorSupply.label)}</strong>: por encima del {r.linkedToCreatorSupply.thresholdPct}% del suministro (
            {r.linkedToCreatorSupply.weight} puntos), más {r.linkedToCreatorSupply.strongWeight} con el {r.linkedToCreatorSupply.strongThresholdPct}% o más,
            más {r.linkedToCreatorSupply.signedEvidence.weight} cuando las compras vinculadas las firmó el creador. Un comprador está vinculado cuando su primer
            financiador fue el creador, comparte con el creador su primer financiador (excluidos los financiadores muy activos) o compró en una transacción
            firmada por el creador.
          </li>
          <li>
            <strong>{t(r.earlyBuyerSupply.label)}</strong>: por encima del {r.earlyBuyerSupply.thresholdPct}% del suministro ({r.earlyBuyerSupply.weight}{" "}
            punto).
          </li>
          <li>
            <strong>{t(r.creatorFirstBuy.label)}</strong>: por encima del {r.creatorFirstBuy.thresholdPct}% del suministro ({r.creatorFirstBuy.weight} punto,
            una señal débil).
          </li>
          <li>La compra en el bloque de lanzamiento (suministro comprado en el bloque de lanzamiento o el siguiente) se muestra como dato y no suma puntos.</li>
          <li>
            Un patrón cuenta cuando aparece en al menos el {LB.creator.repeatsWhenShareAtLeastPct}% de los lanzamientos revisados. Un valor justo por encima de
            un umbral (dentro del {LB.soft.closeMarginOfThresholdPct}% del mismo) está &quot;cerca del umbral&quot; y recibe el {LB.soft.closeCredit * 100}%
            de los puntos.
          </li>
          <li>
            Las reglas que pueden activarse con las mismas compras se agrupan, para que una sola acción no sume puntos dos veces: un grupo recibe su regla más
            alta más {LB.groups[0].bonusPerAdditionalRule} por cada otra regla que se repite.
          </li>
          <li>
            Etiquetas: &quot;{t("no unusual patterns observed")}&quot;, &quot;{t("some unusual patterns")}&quot; (desde{" "}
            {LB.labels.find((l) => l.label === "some unusual patterns")?.minPoints} puntos) y &quot;{t("several unusual patterns")}&quot; (desde{" "}
            {LB.labels.find((l) => l.label === "several unusual patterns")?.minPoints} puntos). Con menos de {LB.creator.minMeasuredForMedium} lanzamientos
            medidos, la etiqueta dice en su lugar &quot;patrones inusuales en el único lanzamiento revisado&quot; (o en los N lanzamientos revisados), y la
            confianza es baja.
          </li>
          <li>
            Las billeteras con {LB.creator.serialLauncherMinLaunches} o más lanzamientos reciben una nota: el resultado describe la rutina de la billetera, no
            un token concreto.
          </li>
        </ul>

        <h2>El estudio de tasas base</h2>
        <p>
          Los umbrales vienen de un estudio de 100 lanzamientos de Pons en Robinhood Chain, elegidos al azar entre los 13.407 lanzamientos hechos entre el 17
          de noviembre y el 16 de diciembre de 2026. 85 de los 100 tuvieron primeros compradores distintos del creador. Cada umbral está cerca del percentil
          95 de esa muestra:
        </p>
        <ul>
          <li>Primera compra del creador: mediana del 1,7% del suministro, percentil 95 del 14,7%.</li>
          <li>Todos los primeros compradores: mediana del 12,9% del suministro, percentil 95 del 40,7%.</li>
          <li>Suministro vinculado al creador: 0% en 93 de 100 lanzamientos.</li>
          <li>Compras firmadas por el creador para otra billetera: ninguna en 97 de 100 lanzamientos.</li>
          <li>Comprado en el bloque de lanzamiento o el siguiente: 0% en 90 de 100 lanzamientos, percentil 95 del 9,0%.</li>
        </ul>
        <p>
          Las tablas completas están en <code>docs/base-rates.md</code> dentro del proyecto. La muestra es pequeña: las colas se basan en unos 5 lanzamientos
          cada una, y los pesos y el nivel de repetición son decisiones de criterio, no mediciones.
        </p>

        <h2>Límites conocidos</h2>
        <ul>
          <li>Solo se revisa Pons. Otros launchpads de Robinhood Chain no, así que la lista de lanzamientos de una billetera nunca es su historial completo.</li>
          <li>
            No hay datos de resultados: &quot;inusual&quot; significa poco común entre lanzamientos ordinarios, no malo, y nada aquí predice cómo le irá a un
            token.
          </li>
          <li>
            Los vínculos se encuentran solo a través de los primeros financiadores de ETH, transferencias directas de ETH y firmantes de transacciones. Las
            billeteras vinculadas de otras formas no se ven.
          </li>
          <li>
            En Pons el precio de lanzamiento es el más bajo que permite la curva, así que el cambio de precio desde el lanzamiento es 0 o positivo por diseño y
            no se puntúa. Tras la graduación, Pons envía la posición del pool a su propio contrato de bloqueo; aún no se ha comprobado cuánto dura ese bloqueo,
            así que la retirada de liquidez tampoco se puntúa.
          </li>
          <li>Las direcciones de los financiadores no tienen etiqueta: no se asignan nombres de exchanges, puentes ni propietarios.</li>
          <li>
            Las billeteras grandes pueden necesitar más de una solicitud: un resultado marcado como &quot;Resultado parcial&quot; se puede continuar con
            &quot;Revisar de nuevo para continuar&quot;.
          </li>
          <li>Cada informe enumera sus propias limitaciones y señales faltantes; nunca se ocultan.</li>
        </ul>

        <p>
          <Link href="/">Revisa una billetera</Link>
        </p>
      </article>
    </main>
  );
}
