import type { Metadata } from "next";
import { cacheLife, cacheTag } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BracketBoard, BracketList, Champion } from "@/components/bracket";
import { db } from "@/db/client";
import { bracketViews } from "@/db/queries/playoffs";
import { tierName } from "@/domain/playoffs/playoffs";
import { seasonBySlug } from "@/db/queries/schedule-screen";
import { PUBLIC_PAGE_LIFE, seasonTag } from "@/lib/public-cache";
import {
  type LeagueParams,
  NO_SEASON,
  publicSeasonParams,
} from "@/lib/static-params";
import type { LeagueInfo } from "@/db/queries/leagues";
import type { LeagueId } from "@/domain/ids";
import { leagueHref } from "@/domain/league/paths";
import { cachedLeague, publicLeague } from "@/lib/league/public";
import { isPublicSeason } from "@/domain/private-events/visibility";

const DESCRIPTION =
  "The playoff bracket: seeds from the final standings, game times and fields, and who moves on.";

/** A public season's name, for the title; null for a draft or none. */
async function cachedSeasonName(leagueId: LeagueId, slug: string) {
  "use cache";
  cacheLife(PUBLIC_PAGE_LIFE);
  const season = await seasonBySlug(db, leagueId, slug);
  if (!season) return null;
  cacheTag(seasonTag(season.id));
  return isPublicSeason(season) ? season.name : null;
}

/** Unique per season and view (WCAG 2.4.2), and the same as the h1. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { league: segment, season: slug, view } = await params;
  const league = slug === NO_SEASON ? null : await cachedLeague(segment);
  const name = league ? await cachedSeasonName(league.id, slug) : null;
  const list = view?.[0] === "list" ? " (list)" : "";
  return {
    title: name ? `${name} playoffs${list}` : "Playoff bracket",
    description: DESCRIPTION,
  };
}

type Props =
  PageProps<"/[lang]/l/[league]/seasons/[season]/bracket/[[...view]]">;

/**
 * Static, like the schedule (ADR 0029): each public season's bracket is
 * prerendered, and another view is rendered in full on its first visit.
 */
export const ensureStatic = "navigation";

export async function generateStaticParams(props: LeagueParams) {
  return (await publicSeasonParams(props)).map((p) => ({ ...p, view: [] }));
}

/**
 * The list view arrives as `?view=list`. src/proxy.ts rewrites it to the
 * optional `[[...view]]` segment, so the page never reads the query string.
 */
export default async function BracketPage({ params }: Props) {
  const { league: segment, season: slug, view } = await params;
  // The build's placeholder when it had no database to read.
  if (slug === NO_SEASON) notFound();
  const asList = view?.[0] === "list";
  if (view !== undefined && view.length > 0 && !asList) notFound();
  const league = await publicLeague(segment, `/seasons/${slug}/bracket`);
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-10">
      <Bracket league={league} slug={slug} asList={asList} />
    </main>
  );
}

/** Cached; publishing a bracket or a final playoff score expires it. */
async function Bracket({
  league,
  slug,
  asList,
}: {
  league: LeagueInfo;
  slug: string;
  asList: boolean;
}) {
  "use cache";
  cacheLife(PUBLIC_PAGE_LIFE);
  const season = await seasonBySlug(db, league.id, slug);
  // Drafts are the league's work in progress, not public.
  if (!season || !isPublicSeason(season)) notFound();
  cacheTag(seasonTag(season.id));
  // One bracket, or one per division without a combined final (ADR 0040).
  const brackets = await bracketViews(db, season.id);
  const base = leagueHref(league, `/seasons/${season.slug}/bracket`);

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-h1">{season.name} playoffs</h1>
        <nav aria-label="Season" className="flex flex-wrap gap-x-4 gap-y-1">
          <Link
            href={leagueHref(league, `/seasons/${season.slug}/schedule`)}
            className="inline-flex min-h-11 items-center text-brand underline"
          >
            Schedule
          </Link>
          <Link
            href={leagueHref(league, `/seasons/${season.slug}/standings`)}
            className="inline-flex min-h-11 items-center text-brand underline"
          >
            Standings
          </Link>
        </nav>
      </header>

      {brackets.length === 0 && season.status === "completed" ? (
        <p className="max-w-prose rounded-card border border-border bg-surface p-6 text-body-lg">
          This season ended without a playoff bracket here. The standings have
          how it finished.
        </p>
      ) : brackets.length === 0 ? (
        <section className="flex flex-col items-start gap-3 rounded-card border border-border bg-surface p-6">
          <p className="sticker">Coming soon</p>
          <p className="max-w-prose text-body-lg">
            The bracket is set from the final standings once the regular season
            ends. Top teams get byes when the field is uneven.
          </p>
        </section>
      ) : (
        <>
          <nav aria-label="Bracket view" className="flex gap-2">
            <Link
              href={base}
              aria-current={asList ? undefined : "page"}
              className={`btn ${asList ? "btn-secondary" : "btn-primary"}`}
            >
              Bracket
            </Link>
            <Link
              href={`${base}?view=list`}
              aria-current={asList ? "page" : undefined}
              className={`btn ${asList ? "btn-primary" : "btn-secondary"}`}
            >
              List
            </Link>
          </nav>
          {brackets.map((bracket) => {
            const division = bracket.division;
            // Several brackets without divisions are tiers of the standings.
            const tier =
              !division && brackets.length > 1
                ? {
                    slug: `tier-${bracket.tier}`,
                    name: `${tierName(bracket.tier)} bracket`,
                  }
                : null;
            const group = division
              ? { slug: division.slug, name: division.name }
              : tier;
            const body = (
              <>
                <Champion bracket={bracket} />
                {asList ? (
                  <BracketList
                    bracket={bracket}
                    headingLevel={group ? 3 : 2}
                    idPrefix={group ? `${group.slug}-` : ""}
                  />
                ) : (
                  <BracketBoard
                    league={league}
                    bracket={bracket}
                    headingLevel={group ? 3 : 2}
                    {...(group ? { name: group.name } : {})}
                  />
                )}
              </>
            );
            return group ? (
              <section
                key={bracket.id}
                aria-labelledby={`bracket-${group.slug}`}
                className="flex flex-col gap-4"
              >
                <h2 id={`bracket-${group.slug}`} className="text-h2">
                  {group.name}
                </h2>
                {body}
              </section>
            ) : (
              <div key={bracket.id} className="flex flex-col gap-4">
                {body}
              </div>
            );
          })}
          <p className="max-w-prose text-small text-text-muted">
            Seeds come from the final standings, ties broken by the
            league&apos;s tiebreakers. Playoff games can&apos;t end in a tie,
            and winners move on as soon as a score is final.
          </p>
        </>
      )}
    </>
  );
}
