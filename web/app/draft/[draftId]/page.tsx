import DraftEditor from "../../../components/draft-editor";

export function generateStaticParams() {
  return [{ draftId: "__shell__" }];
}

export default async function DraftPage({ params }: { params: Promise<{ draftId: string }> }) {
  const { draftId } = await params;
  return <DraftEditor draftId={draftId} />;
}
