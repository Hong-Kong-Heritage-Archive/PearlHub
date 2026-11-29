import ArtifactDetail from "../../../components/artifact-detail";

export function generateStaticParams() {
  return [{ artifactId: "__shell__" }];
}

export default async function ArtifactDetailPage({ params }: { params: Promise<{ artifactId: string }> }) {
  const { artifactId } = await params;
  return <ArtifactDetail artifactId={artifactId} />;
}
