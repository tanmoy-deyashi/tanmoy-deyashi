
import fs from "node:fs/promises";
import path from "node:path";

// ==================================================
// CONFIGURATION
// ==================================================

const USERNAME = process.env.GITHUB_USERNAME;
const TOKEN = process.env.GITHUB_TOKEN;

const OUTPUT_DIR = path.resolve("dist/analytics");

const REST_API = "https://api.github.com";
const GRAPHQL_API = "https://api.github.com/graphql";

const THEME = {
  background: "#0d1117",
  border: "#30363d",
  title: "#60a5fa",
  text: "#c9d1d9",
  muted: "#94a3b8",
  accent: "#60a5fa",
  grid: "#21262d",
};

const LANGUAGE_COLORS = {
  JavaScript: "#f1e05a",
  TypeScript: "#3178c6",
  Python: "#3572a5",
  HTML: "#e34c26",
  CSS: "#563d7c",
  SCSS: "#c6538c",
  Shell: "#89e051",
  Java: "#b07219",
  PHP: "#4F5D95",
  Go: "#00ADD8",
  Rust: "#dea584",
  Dockerfile: "#384d54",
  Vue: "#41b883",
  Ruby: "#701516",
  Other: "#94a3b8",
};

if (!USERNAME || !TOKEN) {
  throw new Error(
    "GITHUB_USERNAME and GITHUB_TOKEN are required."
  );
}

// ==================================================
// API CLIENT
// ==================================================

async function request(url, options = {}) {
  const parsedUrl = new URL(url);

  if (parsedUrl.origin !== REST_API) {
    throw new Error("Unexpected API origin.");
  }

  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "github-profile-analytics",
      ...options.headers,
    },
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(
      `GitHub API request failed: ${response.status} ${response.statusText}`
    );
  }

  return response.json();
}

async function graphql(query, variables = {}) {
  const response = await request(GRAPHQL_API, {
    method: "POST",
    body: JSON.stringify({
      query,
      variables,
    }),
  });

  if (response.errors?.length) {
    throw new Error(
      response.errors.map((error) => error.message).join("; ")
    );
  }

  return response.data;
}

// ==================================================
// FETCH CONTRIBUTION DATA
// ==================================================

async function getContributionData() {
  const query = `
    query ($username: String!) {
      user(login: $username) {
        login
        name
        followers {
          totalCount
        }
        repositories(privacy: PUBLIC, ownerAffiliations: OWNER) {
          totalCount
        }
        contributionsCollection {
          totalCommitContributions
          totalPullRequestContributions
          totalIssueContributions
          totalPullRequestReviewContributions

          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
      }
    }
  `;

  const data = await graphql(query, {
    username: USERNAME,
  });

  if (!data?.user) {
    throw new Error("GitHub user was not found.");
  }

  return data.user;
}

// ==================================================
// FETCH PUBLIC REPOSITORIES
// ==================================================

async function getRepositories() {
  const repositories = [];
  let page = 1;

  while (true) {
    const url = new URL(
      `/users/${encodeURIComponent(USERNAME)}/repos`,
      REST_API
    );

    url.searchParams.set("type", "owner");
    url.searchParams.set("per_page", "100");
    url.searchParams.set("page", String(page));

    const result = await request(url.toString());

    repositories.push(
      ...result.filter(
        (repository) =>
          !repository.fork &&
          !repository.private &&
          repository.name.toLowerCase() !== USERNAME.toLowerCase()
      )
    );

    if (result.length < 100) {
      break;
    }

    page++;
  }

  return repositories;
}

// ==================================================
// FETCH LANGUAGE DISTRIBUTION
// ==================================================

async function getLanguageStatistics(repositories) {
  const languages = new Map();

  // Limit concurrency to reduce API pressure.
  const batchSize = 5;

  for (
    let index = 0;
    index < repositories.length;
    index += batchSize
  ) {
    const batch = repositories.slice(
      index,
      index + batchSize
    );

    const results = await Promise.all(
      batch.map((repository) =>
        request(
          `${REST_API}/repos/${encodeURIComponent(
            repository.owner.login
          )}/${encodeURIComponent(repository.name)}/languages`
        )
      )
    );

    for (const result of results) {
      for (const [language, bytes] of Object.entries(result)) {
        languages.set(
          language,
          (languages.get(language) || 0) + bytes
        );
      }
    }
  }

  const sorted = [...languages.entries()].sort(
    (first, second) => second[1] - first[1]
  );

  const totalBytes = sorted.reduce(
    (total, [, bytes]) => total + bytes,
    0
  );

  if (!totalBytes) {
    return [];
  }

  const topLanguages = sorted.slice(0, 8);
  const remainingLanguages = sorted.slice(8);

  if (remainingLanguages.length) {
    topLanguages.push([
      "Other",
      remainingLanguages.reduce(
        (total, [, bytes]) => total + bytes,
        0
      ),
    ]);
  }

  return topLanguages.map(([name, bytes]) => ({
    name,
    bytes,
    percentage: (bytes / totalBytes) * 100,
    color: LANGUAGE_COLORS[name] || THEME.muted,
  }));
}

// ==================================================
// SVG UTILITIES
// ==================================================

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("en-US");
}

function text(
  x,
  y,
  value,
  {
    size = 14,
    color = THEME.text,
    weight = 400,
    anchor = "start",
  } = {}
) {
  return `
    <text
      x="${x}"
      y="${y}"
      fill="${color}"
      font-size="${size}"
      font-weight="${weight}"
      text-anchor="${anchor}"
    >${escapeXml(value)}</text>
  `;
}

function createSvg(width, height, title, content) {
  return `
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="${width}"
  height="${height}"
  viewBox="0 0 ${width} ${height}"
  role="img"
  aria-label="${escapeXml(title)}"
>
  <title>${escapeXml(title)}</title>

  <rect
    x="0.5"
    y="0.5"
    width="${width - 1}"
    height="${height - 1}"
    rx="10"
    fill="${THEME.background}"
    stroke="${THEME.border}"
  />

  <g font-family="Segoe UI, Ubuntu, Arial, sans-serif">
    ${text(25, 36, title, {
      size: 20,
      color: THEME.title,
      weight: 600,
    })}

    ${content}
  </g>
</svg>
  `.trim();
}

// ==================================================
// GENERATE GITHUB STATISTICS CARD
// ==================================================

function generateStatsSvg(user, repositories) {
  const contributions = user.contributionsCollection;

  const totalStars = repositories.reduce(
    (total, repository) =>
      total + repository.stargazers_count,
    0
  );

  const statistics = [
    ["Total Stars (selected repos)", totalStars],
    [
      "Commits (last year)",
      contributions.totalCommitContributions,
    ],
    [
      "Pull Requests (last year)",
      contributions.totalPullRequestContributions,
    ],
    [
      "Issues (last year)",
      contributions.totalIssueContributions,
    ],
    [
      "Code Reviews (last year)",
      contributions.totalPullRequestReviewContributions,
    ],
    [
      "Total Contributions (last year)",
      contributions.contributionCalendar.totalContributions,
    ],
    [
      "Public Repositories",
      user.repositories.totalCount,
    ],
    ["Followers", user.followers.totalCount],
  ];

  const width = 520;
  const height = 90 + statistics.length * 31;

  const content = statistics
    .map(([label, value], index) => {
      const y = 70 + index * 31;

      return `
        <circle
          cx="29"
          cy="${y - 5}"
          r="4"
          fill="${THEME.accent}"
        />

        ${text(43, y, label)}

        ${text(width - 25, y, formatNumber(value), {
          weight: 600,
          anchor: "end",
        })}
      `;
    })
    .join("");

  return createSvg(
    width,
    height,
    "GitHub Statistics",
    content
  );
}

// ==================================================
// GENERATE TOP LANGUAGES CARD
// ==================================================

function generateLanguagesSvg(languages) {
  const width = 520;

  if (!languages.length) {
    return createSvg(
      width,
      110,
      "Most Used Languages",
      text(25, 75, "No public language data available.")
    );
  }

  const height = 125 + languages.length * 27;
  const barWidth = width - 50;

  let offset = 25;

  const bars = languages
    .map((language) => {
      const segmentWidth =
        (language.percentage / 100) * barWidth;

      const segment = `
        <rect
          x="${offset}"
          y="58"
          width="${segmentWidth}"
          height="12"
          fill="${language.color}"
        />
      `;

      offset += segmentWidth;

      return segment;
    })
    .join("");

  const legend = languages
    .map((language, index) => {
      const y = 101 + index * 27;

      return `
        <circle
          cx="30"
          cy="${y - 5}"
          r="5"
          fill="${language.color}"
        />

        ${text(44, y, language.name)}

        ${text(
          width - 25,
          y,
          `${language.percentage.toFixed(1)}%`,
          {
            anchor: "end",
            weight: 600,
          }
        )}
      `;
    })
    .join("");

  return createSvg(
    width,
    height,
    "Most Used Languages",
    `
      <defs>
        <clipPath id="language-bar">
          <rect
            x="25"
            y="58"
            width="${barWidth}"
            height="12"
            rx="6"
          />
        </clipPath>
      </defs>

      <g clip-path="url(#language-bar)">
        ${bars}
      </g>

      ${legend}

      ${text(
        25,
        height - 15,
        "Based on source code bytes in selected public repositories.",
        {
          size: 10,
          color: THEME.muted,
        }
      )}
    `
  );
}

// ==================================================
// GENERATE CONTRIBUTION ACTIVITY GRAPH
// ==================================================

function generateActivitySvg(user) {
  const days = user.contributionsCollection
    .contributionCalendar.weeks
    .flatMap((week) => week.contributionDays)
    .sort((first, second) =>
      first.date.localeCompare(second.date)
    )
    .slice(-30);

  const width = 900;
  const height = 320;

  if (!days.length) {
    return createSvg(
      width,
      110,
      "Contribution Activity",
      text(25, 75, "No contribution data available.")
    );
  }

  const padding = {
    left: 55,
    right: 30,
    top: 80,
    bottom: 60,
  };

  const chartWidth =
    width - padding.left - padding.right;

  const chartHeight =
    height - padding.top - padding.bottom;

  const baseline = padding.top + chartHeight;

  const maxCount = Math.max(
    1,
    ...days.map((day) => day.contributionCount)
  );

  const step = Math.max(1, Math.ceil(maxCount / 4));
  const maxValue = step * 4;

  const points = days.map((day, index) => ({
    x:
      padding.left +
      (index / Math.max(1, days.length - 1)) *
        chartWidth,

    y:
      padding.top +
      chartHeight -
      (day.contributionCount / maxValue) *
        chartHeight,

    ...day,
  }));

  const linePath = points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`
    )
    .join(" ");

  const areaPath = `
    ${linePath}
    L ${points.at(-1).x} ${baseline}
    L ${points[0].x} ${baseline}
    Z
  `;

  const grid = Array.from(
    { length: 5 },
    (_, index) => {
      const value = index * step;

      const y =
        baseline -
        (value / maxValue) * chartHeight;

      return `
        <line
          x1="${padding.left}"
          y1="${y}"
          x2="${width - padding.right}"
          y2="${y}"
          stroke="${THEME.grid}"
          stroke-dasharray="4 4"
        />

        ${text(padding.left - 12, y + 4, value, {
          size: 11,
          color: THEME.muted,
          anchor: "end",
        })}
      `;
    }
  ).join("");

  const dots = points
    .map(
      (point) => `
        <circle
          cx="${point.x}"
          cy="${point.y}"
          r="3"
          fill="${THEME.accent}"
        >
          <title>${escapeXml(
            `${point.date}: ${point.contributionCount} contributions`
          )}</title>
        </circle>
      `
    )
    .join("");

  const dateLabels = points
    .filter(
      (_, index) =>
        index % 5 === 0 ||
        index === points.length - 1
    )
    .map((point) =>
      text(
        point.x,
        baseline + 25,
        point.date.slice(5),
        {
          size: 11,
          color: THEME.muted,
          anchor: "middle",
        }
      )
    )
    .join("");

  const total = days.reduce(
    (sum, day) => sum + day.contributionCount,
    0
  );

  return createSvg(
    width,
    height,
    "Contribution Activity — Last 30 Days",
    `
      <defs>
        <linearGradient
          id="area-gradient"
          x1="0"
          y1="0"
          x2="0"
          y2="1"
        >
          <stop
            offset="0%"
            stop-color="${THEME.accent}"
            stop-opacity="0.35"
          />
          <stop
            offset="100%"
            stop-color="${THEME.accent}"
            stop-opacity="0.02"
          />
        </linearGradient>
      </defs>

      ${text(
        25,
        58,
        `${formatNumber(total)} contributions`,
        {
          size: 12,
          color: THEME.muted,
        }
      )}

      ${grid}

      <path
        d="${areaPath}"
        fill="url(#area-gradient)"
      />

      <path
        d="${linePath}"
        fill="none"
        stroke="${THEME.accent}"
        stroke-width="2.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />

      ${dots}
      ${dateLabels}
    `
  );
}

// ==================================================
// MAIN EXECUTION
// ==================================================

async function main() {
  console.log(`Generating analytics for ${USERNAME}`);

  await fs.mkdir(OUTPUT_DIR, {
    recursive: true,
  });

  console.log("Fetching GitHub contribution data...");

  const user = await getContributionData();

  console.log("Fetching public repositories...");

  const repositories = await getRepositories();

  console.log(
    `Selected repositories: ${repositories.length}`
  );

  console.log("Fetching language statistics...");

  const languages = await getLanguageStatistics(
    repositories
  );

  const assets = {
    "github-stats.svg": generateStatsSvg(
      user,
      repositories
    ),

    "top-languages.svg": generateLanguagesSvg(
      languages
    ),

    "activity-graph.svg": generateActivitySvg(user),
  };

  for (const [filename, content] of Object.entries(assets)) {
    await fs.writeFile(
      path.join(OUTPUT_DIR, filename),
      content,
      "utf8"
    );

    console.log(`Generated: ${filename}`);
  }

  console.log("All analytics generated successfully.");
}

main().catch((error) => {
  console.error("Analytics generation failed:", error.message);
  process.exitCode = 1;
});
