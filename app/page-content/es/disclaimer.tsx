import { PageSection, StaticPage } from "../../static-page";
import { TranslationNote } from "../section";

// The Disclaimer in Spanish, for reference. The English version (../disclaimer.tsx) is the one that applies.
export default function DisclaimerContent() {
  return (
    <StaticPage
      label="Aviso legal"
      title="Aviso legal"
      intro="Lee esto antes de confiar en cualquier cosa que muestre Pion."
      meta={<TranslationNote>Esta página es una traducción solo como referencia. Si hay alguna diferencia, prevalece la versión en inglés.</TranslationNote>}
    >
      <PageSection title="No es asesoramiento financiero">
        <p>
          Pion describe datos públicos de la cadena. Nada en este sitio es asesoramiento financiero, de inversión, legal o fiscal, y nada aquí es una
          recomendación para comprar, vender o mantener ningún token.
        </p>
      </PageSection>

      <PageSection title="Qué significa “inusual”">
        <p>
          &ldquo;Inusual&rdquo; significa poco común comparado con lanzamientos ordinarios. Es una afirmación sobre la frecuencia con la que aparece un
          patrón, no un juicio sobre la intención de nadie.
        </p>
      </PageSection>

      <PageSection title="Confianza">
        <p>
          Cada resultado indica su confianza. Un resultado nunca se presenta como seguro, y una puntuación alta o un historial de lanzamientos limpio no
          garantiza nada.
        </p>
      </PageSection>

      <PageSection title="Los datos pueden estar incompletos">
        <p>
          Los datos de la cadena pueden estar incompletos o llegar con retraso, las fuentes de datos pueden no estar disponibles y algunas señales no se pueden
          comprobar en absoluto. Cada informe enumera sus limitaciones y las señales que no pudo comprobar.
        </p>
      </PageSection>

      <PageSection title="Las puntuaciones pueden equivocarse">
        <p>Las puntuaciones y etiquetas salen de reglas sencillas y pueden equivocarse. Nunca deben ser la única base para ninguna decisión.</p>
      </PageSection>

      <PageSection title="Independencia">
        <p>
          Pion es independiente. No está afiliado, respaldado ni patrocinado por las redes o launchpads de los que lee datos, como Robinhood Chain o Pons.
        </p>
      </PageSection>
    </StaticPage>
  );
}
