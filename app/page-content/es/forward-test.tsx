import { PageSection, StaticPage } from "../../static-page";

// The forward-test page in Spanish. The English version (../forward-test.tsx) is the source. No numbers.
export default function ForwardTestContent() {
  return (
    <StaticPage
      label="Prueba prospectiva"
      title="Prueba prospectiva"
      intro="Una prueba pública de las reglas de comportamiento de lanzamiento de Pion: primero se registran las evaluaciones y después se miden los resultados."
    >
      <PageSection title="Por qué una prueba prospectiva">
        <p>
          Es fácil hacer que unas reglas parezcan buenas con datos que ya has visto. Una prueba prospectiva lo evita: cada evaluación se registra antes de que
          nadie sepa qué le pasará al token, así que las reglas no se pueden ajustar para que encajen con el resultado.
        </p>
      </PageSection>

      <PageSection title="Cómo funciona">
        <ol>
          <li>
            <strong>Registrar.</strong> Los lanzamientos nuevos se evalúan con las reglas vigentes ese día, cuando cada lanzamiento tiene al menos una hora.
          </li>
          <li>
            <strong>Congelar.</strong> Cada evaluación se guarda como un registro antes de conocer su resultado. Los registros solo se añaden: nunca se editan
            ni se eliminan.
          </li>
          <li>
            <strong>Medir.</strong> Siete días después de cada lanzamiento, su resultado se mide con métricas elegidas y escritas de antemano
            (preregistradas): cuánto cayó el precio desde su punto más alto en los primeros siete días, y cómo cambió el precio entre una hora y siete días
            después del lanzamiento.
          </li>
          <li>
            <strong>Informar.</strong> Los resultados se comparan entre grupos de evaluación. Los grupos demasiado pequeños para sacar una conclusión se
            indican como tales.
          </li>
        </ol>
      </PageSection>

      <PageSection title="Se publica en cualquier caso">
        <p>Los resultados se publicarán tanto si apoyan las reglas como si no. Un resultado que no las apoya es tan útil como uno que sí.</p>
      </PageSection>

      <section className="panel page-section results-pending" aria-labelledby="forward-results">
        <h2 id="forward-results">Resultados</h2>
        <p>
          <strong>Los resultados se publicarán aquí cuando se hayan medido.</strong>
        </p>
      </section>
    </StaticPage>
  );
}
