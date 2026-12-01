import Playground from "../../../../../../components/playground";

export function generateStaticParams() {
  return [{ artifactId: "__shell__", version: "__shell__" }];
}

export default async function PlaygroundPage({
  params,
}: {
  params: Promise<{ artifactId: string; version: string }>;
}) {
  const { artifactId, version } = await params;
  return <Playground key={`${artifactId}:${version}`} artifactId={artifactId} version={version} />;
}
