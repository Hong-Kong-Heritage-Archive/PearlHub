import ArtifactVersions from "../../../../components/artifact-versions";

export function generateStaticParams() {
  return [{ artifactId: "__shell__" }];
}

export default async function ArtifactVersionsPage({ params }: { params: Promise<{ artifactId: string }> }) {
  const { artifactId } = await params;
  return <ArtifactVersions artifactId={artifactId} />;
}
