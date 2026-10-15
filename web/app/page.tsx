import { ModelCatalog } from '@/components/model-catalog';
import { CatalogErrorBoundary } from '@/components/catalog-error-boundary';

export default function Home() {
  return <CatalogErrorBoundary><ModelCatalog /></CatalogErrorBoundary>;
}

