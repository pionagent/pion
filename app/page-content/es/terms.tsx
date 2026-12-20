import Link from "next/link";
import { LAST_UPDATED } from "@/lib/site";
import { StaticPage } from "../../static-page";
import { LastUpdated, localDate, SubSection, TranslationNote } from "../section";

// Terms of use in Spanish, for reference. The English version (../terms.tsx) is the one that applies.
export default function TermsContent() {
  return (
    <StaticPage
      label="Términos"
      title="Términos de uso"
      intro="Estos términos están escritos con palabras sencillas. Al usar Pion, los aceptas."
      meta={
        <>
          <LastUpdated date={localDate(LAST_UPDATED, "es-ES")} label="Última actualización" />
          <TranslationNote>Esta página es una traducción solo como referencia. Si hay alguna diferencia, prevalece la versión en inglés.</TranslationNote>
        </>
      }
    >
      <SubSection title="Qué es el servicio">
        <p>
          Pion es una herramienta informativa de solo lectura. Lee datos públicos de Robinhood Chain y los explica. No firma ni envía transacciones, no custodia
          fondos y no actúa en tu nombre.
        </p>
      </SubSection>

      <SubSection title="No es asesoramiento financiero">
        <p>
          Nada de lo que muestra Pion es asesoramiento financiero, de inversión, legal o fiscal, ni una recomendación para comprar, vender o mantener ningún
          token.
        </p>
      </SubSection>

      <SubSection title="Sin garantía">
        <p>
          Pion se ofrece tal cual, sin ninguna garantía. No se garantiza que los resultados sean exactos o completos, ni que el servicio esté disponible en un
          momento dado. Los resultados pueden estar incompletos, llegar con retraso o ser erróneos.
        </p>
      </SubSection>

      <SubSection title="Tus decisiones">
        <p>Eres responsable de tus propias decisiones. No uses un resultado de Pion como única base para ninguna decisión.</p>
      </SubSection>

      <SubSection title="Uso aceptable">
        <ul>
          <li>No sometas el servicio a una carga automatizada abusiva.</li>
          <li>No intentes eludir el control de acceso, los límites de inicio de sesión ni ningún otro límite.</li>
          <li>No uses el servicio para infringir la ley ni para dañar a otros.</li>
        </ul>
      </SubSection>

      <SubSection title="Cambios en el servicio">
        <p>El servicio puede cambiar, pausarse o retirarse en cualquier momento, con o sin aviso.</p>
      </SubSection>

      <SubSection title="Independencia">
        <p>Pion es independiente. No está afiliado, respaldado ni patrocinado por Robinhood Chain, Pons ni ningún launchpad o exchange.</p>
      </SubSection>

      <SubSection title="Limitación de responsabilidad">
        <p>
          En la medida en que la ley lo permita, las personas detrás de Pion no son responsables de ninguna pérdida o daño derivado del uso del servicio o de
          confiar en sus resultados.
        </p>
      </SubSection>

      <SubSection title="Cambios en estos términos">
        <p>
          Estos términos pueden actualizarse. La fecha de arriba muestra la última versión; usar Pion después de un cambio significa que aceptas los términos
          actualizados.
        </p>
      </SubSection>

      <p className="small">
        Consulta también el <Link href="/disclaimer">Aviso legal</Link>.
      </p>
    </StaticPage>
  );
}
