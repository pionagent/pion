import Link from "next/link";
import { pionLaunched } from "@/lib/holder/launched";
import { StaticPage } from "../../static-page";
import { SubSection } from "../section";

// The About page (/about), in Spanish. The English version (../about.tsx) is the source.
export default function AboutContent() {
  return (
    <StaticPage
      label="Acerca de"
      title="Acerca de Pion"
      intro="Pion es una herramienta independiente y de solo lectura que lee datos públicos de Robinhood Chain y explica lo que encuentra sobre una billetera y los tokens que lanzó."
    >
      <div className="section-grid">
        <SubSection title="Qué es Pion">
          <p>
            Pion consulta una billetera en Robinhood Chain y convierte los datos públicos de la cadena en un informe fácil de leer. Explica las señales de la
            billetera y de sus lanzamientos con palabras sencillas, junto con los números detrás de cada una, para que puedas comprobarlos tú mismo.
          </p>
        </SubSection>

        <SubSection title="Qué hace">
          <ul>
            <li>
              <strong>Antigüedad de la billetera:</strong> cuánto tiempo hace que envió su primera transacción.
            </li>
            <li>
              <strong>Actividad:</strong> en cuántos días estuvo activa la billetera.
            </li>
            <li>
              <strong>Saldo de ETH:</strong> el saldo actual del token nativo.
            </li>
            <li>
              <strong>Origen de los fondos:</strong> de dónde vino el primer ETH de la billetera, con un paso más hacia atrás.
            </li>
            <li>
              <strong>Comportamiento de lanzamiento:</strong> los tokens que la billetera lanzó en Pons, comparados con lanzamientos ordinarios.
            </li>
          </ul>
        </SubSection>

        <SubSection title="Lo que nunca hace">
          <ul>
            <li>Nunca firma ni envía transacciones.</li>
            <li>Nunca custodia fondos.</li>
            <li>
              {pionLaunched()
                ? "Nunca pide claves privadas, frases semilla, transacciones ni aprobaciones. Conectar una billetera es opcional y solo demuestra que tienes PION."
                : "Nunca pide claves privadas, frases semilla ni conectar una billetera."}
            </li>
          </ul>
          <p>Pion solo lee datos públicos. Es de solo lectura de principio a fin.</p>
        </SubSection>

        <SubSection title="Cómo se obtienen los resultados">
          <p>
            Cada resultado sale de reglas fijas aplicadas a los datos de la cadena, no de un modelo de IA. Cada punto de una puntuación y cada patrón de
            lanzamiento proviene de una regla con nombre y un umbral declarado, y cada resultado indica su confianza, sus limitaciones y las señales que no pudo
            comprobar. La página de <Link href="/method">Método</Link> explica las fuentes de datos, las reglas y sus límites conocidos.
          </p>
        </SubSection>
      </div>
    </StaticPage>
  );
}
