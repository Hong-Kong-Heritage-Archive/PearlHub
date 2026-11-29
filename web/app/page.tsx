"use client";

import { useEffect, useState } from "react";
import ArtifactDiscovery from "../components/artifact-discovery";
import ArtifactDetail from "../components/artifact-detail";
import ArtifactVersions from "../components/artifact-versions";
import PublishedVersionView from "../components/published-version";
import Playground from "../components/playground";
import DraftEditor from "../components/draft-editor";

export default function HomePage() {
  const [pathname, setPathname] = useState("/");

  useEffect(() => {
    setPathname(window.location.pathname);
  }, []);

  const draftMatch = /^\/draft\/([^/]+)\/?$/.exec(pathname);
  if (draftMatch) return <DraftEditor draftId={decodeURIComponent(draftMatch[1])} />;

  const playgroundMatch = /^\/artifacts\/([^/]+)\/versions\/([^/]+)\/playground\/?$/.exec(pathname);
  if (playgroundMatch) {
    return (
      <Playground
        key={`${decodeURIComponent(playgroundMatch[1])}:${decodeURIComponent(playgroundMatch[2])}`}
        artifactId={decodeURIComponent(playgroundMatch[1])}
        version={decodeURIComponent(playgroundMatch[2])}
      />
    );
  }

  const versionMatch = /^\/artifacts\/([^/]+)\/versions\/([^/]+)\/?$/.exec(pathname);
  if (versionMatch) {
    return (
      <PublishedVersionView
        artifactId={decodeURIComponent(versionMatch[1])}
        version={decodeURIComponent(versionMatch[2])}
      />
    );
  }

  const versionsMatch = /^\/artifacts\/([^/]+)\/versions\/?$/.exec(pathname);
  if (versionsMatch) return <ArtifactVersions artifactId={decodeURIComponent(versionsMatch[1])} />;

  const artifactMatch = /^\/artifacts\/([^/]+)\/?$/.exec(pathname);
  if (artifactMatch) return <ArtifactDetail artifactId={decodeURIComponent(artifactMatch[1])} />;

  return <ArtifactDiscovery />;
}
