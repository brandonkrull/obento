import { HomeScreen } from "@/components/HomeScreen";
import { Unavailable } from "@/components/Unavailable";
import { homeTiles, portalEnv, serverClock } from "@/server/portal";

// Read on every request: tiles.yaml can change while the portal runs.
export const dynamic = "force-dynamic";

export default async function Home() {
  const env = portalEnv();
  const result = await homeTiles();
  if (!result.ok) return <Unavailable title={env.title} />;
  const clock = serverClock();
  return (
    <HomeScreen
      title={env.title}
      tiles={result.tiles}
      appsDomain={env.appsDomain}
      initialGreeting={clock.greeting}
      initialDate={clock.date}
    />
  );
}
