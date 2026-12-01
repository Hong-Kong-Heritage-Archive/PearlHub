import PublishedVersionView from "../../../../../components/published-version";

export function generateStaticParams() {
  return [{ artifactId: "__shell__", version: "__shell__" }];
}

export default async function PublishedVersionPage({ params }: { params: Promise<{ artifactId: string; version: string }> }) {
  const { artifactId, version } = await params;
  return <PublishedVersionView artifactId={artifactId} version={version} />;
}
