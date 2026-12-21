import Link from "next/link";
import { pionLaunched } from "@/lib/holder/launched";
import { CONTACT_EMAIL, LAST_UPDATED } from "@/lib/site";
import { LAUNCHPADS } from "@/lib/tools/launchpads";
import { LastUpdated, localDate } from "../section";
import Toc from "../toc";

// The litepaper in Spanish. The English version (../litepaper.tsx) is the source.

const launchpadNames = LAUNCHPADS.map((l) => l.name).join(", ");

const SECTIONS = [
  { id: "summary", title: "Resumen" },
  { id: "problem", title: "El problema" },
  { id: "what", title: "Qué hace Pion" },
  { id: "how", title: "Cómo funciona" },
  { id: "principles", title: "Principios" },
  { id: "limits", title: "Límites honestos" },
  { id: "testing", title: "Pruebas en público" },
  { id: "not", title: "Lo que Pion no es" },
  { id: "roadmap", title: "Hoja de ruta" },
  ...(CONTACT_EMAIL ? [{ id: "contact", title: "Contacto" }] : []),
] as const;

function Part({ id, children }: { id: (typeof SECTIONS)[number]["id"]; children: React.ReactNode }) {
  const title = SECTIONS.find((s) => s.id === id)?.title ?? id;
  return (
    <section id={id} className="panel page-section litepaper-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </section>
  );
}

export default function LitepaperContent() {
  return (
    <main className="page">
      <header className="page-head">
        <p className="eyebrow">Litepaper</p>
        <h1>Litepaper de Pion</h1>
        <p className="page-intro">Una descripción breve de qué es Pion, cómo funciona y qué no hace.</p>
        <LastUpdated date={localDate(LAST_UPDATED, "es-ES")} label="Última actualización" />
      </header>

      <div className="toc-layout">
        <Toc items={SECTIONS} label="Contenido del litepaper" />

        <div className="page-sections">
          <Part id="summary">
            <p>
              Pion es una herramienta de solo lectura que mira una billetera en Robinhood Chain y explica, con palabras sencillas, lo que muestra su historial
              público: qué antigüedad tiene, cuánta actividad ha tenido, cómo se financió y cómo se comportaron los tokens que lanzó. Cada resultado viene con
              sus motivos, su confianza y sus límites.
            </p>
          </Part>

          <Part id="problem">
            <p>
              En una red nueva, la mayoría de las billeteras también son nuevas. Antes de interactuar con un token o con su creador, la gente suele querer
              saber quién está detrás de una billetera, pero los datos en bruto de la cadena son difíciles de leer: largas listas de transacciones, contratos
              desconocidos y ningún contexto sobre qué es lo normal.
            </p>
          </Part>

          <Part id="what">
            <ul>
              <li>Lee el historial público de una billetera a la vez.</li>
              <li>Da una puntuación de reputación con una breve explicación de dónde salió cada punto.</li>
              <li>Describe cómo se financió la billetera y qué tokens lanzó en los launchpads compatibles ({launchpadNames}).</li>
              <li>Señala patrones de lanzamiento poco comunes comparados con lanzamientos ordinarios, sin juzgar intenciones.</li>
              <li>Indica lo que no pudo comprobar, para que los datos que faltan nunca se muestren como un resultado limpio.</li>
            </ul>
          </Part>

          <Part id="how">
            <p>
              Pion lee los datos directamente de la cadena a través de un proveedor de datos, aplica reglas fijas y publicadas, y muestra el resultado. La misma
              entrada da la misma salida; no hay ningún modelo oculto ni IA en la puntuación. La página de <Link href="/method">Método</Link> y la{" "}
              <Link href="/docs">documentación</Link> describen cada regla y cada peso.
            </p>
          </Part>

          <Part id="principles">
            <ul>
              <li>
                <strong>Solo lectura.</strong>{" "}
                {pionLaunched()
                  ? "Pion nunca te pide enviar fondos ni aprobar nada. Conectar una billetera es opcional: un mensaje firmado gratuito que demuestra que tienes PION."
                  : "Pion nunca te pide conectar una billetera, firmar nada ni enviar fondos."}
              </li>
              <li>
                <strong>Explicarlo todo.</strong> Cada puntuación muestra sus motivos; nada es una caja negra.
              </li>
              <li>
                <strong>Lenguaje neutral.</strong> Los resultados describen lo que muestran los datos, no lo que alguien pretendía.
              </li>
              <li>
                <strong>Mostrar los huecos.</strong> La confianza baja cuando faltan datos, y el informe dice qué faltaba.
              </li>
              <li>
                <strong>Recoger lo mínimo posible.</strong> Sin cuentas, sin rastreo, sin analítica. Consulta <Link href="/privacy">Privacidad</Link>.
              </li>
            </ul>
          </Part>

          <Part id="limits">
            <ul>
              <li>Las reglas aún no se han validado como predictores de cómo se comportará después un token o una billetera. Describen el pasado.</li>
              <li>&ldquo;Inusual&rdquo; significa poco común comparado con lanzamientos ordinarios. No es una afirmación sobre la intención de nadie.</li>
              <li>Los datos de la cadena pueden estar incompletos o llegar con retraso, y algunos launchpads y señales no se revisan en absoluto.</li>
              <li>Una puntuación alta no es una garantía, y una puntuación baja no es una acusación.</li>
            </ul>
          </Part>

          <Part id="testing">
            <p>
              Para saber si las reglas significan algo, Pion hace una prueba prospectiva: registra sus resultados ahora y mide después lo que pasó, sin cambiar
              las reglas entretanto. Los resultados se publicarán en la página de <Link href="/forward-test">Prueba prospectiva</Link> cuando se hayan medido.
            </p>
          </Part>

          <Part id="not">
            <ul>
              <li>No es una herramienta de trading ni un servicio de señales.</li>
              <li>
                No es asesoramiento financiero. Consulta el <Link href="/disclaimer">Aviso legal</Link>.
              </li>
              <li>{pionLaunched() ? "Sin puntuaciones pagadas. El token PION da más informes, nunca una mejor puntuación." : "Sin token. Pion no tiene uno."}</li>
              <li>Sin custodia. Pion nunca guarda, mueve ni tiene acceso a los fondos de nadie.</li>
            </ul>
          </Part>

          <Part id="roadmap">
            <p>La dirección, en palabras sencillas. Sin fechas y sin promesas.</p>
            <ul>
              <li>Compatibilidad con más launchpads.</li>
              <li>Informes más claros y fáciles de leer de un vistazo.</li>
              <li>Publicar los resultados de la prueba prospectiva, sean cuales sean.</li>
            </ul>
          </Part>

          {CONTACT_EMAIL && (
            <Part id="contact">
              <p>
                <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
              </p>
            </Part>
          )}
        </div>
      </div>
    </main>
  );
}
