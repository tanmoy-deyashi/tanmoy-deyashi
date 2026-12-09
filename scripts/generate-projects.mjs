
import fs from "node:fs/promises";
import path from "node:path";

// ==================================================
// CONFIGURATION
// ==================================================

const TOKEN = process.env.GITHUB_TOKEN;
const OWNER = process.env.GITHUB_USERNAME;

const CONFIG_PATH = path.resolve(
  "config/featured-projects.json"
);

const OUTPUT_DIR = path.resolve("dist/projects");

const API_URL = "https://api.github.com";

const THEME = {
  background: "#0d1117",
  border: "#30363d",
  title: "#60a5fa",
  text: "#c9d1d9",
  muted: "#94a3b8",
  accent: "#60a5fa",
  categoryBackground: "#172554",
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
  PHP: "#4f5d95",
  Go: "#00add8",
  Rust: "#dea584",
  Dockerfile: "#384d54",
};

if (!TOKEN || !OWNER) {
  throw new Error(
    "GITHUB_TOKEN and GITHUB_USERNAME are required."
  );
}

// ==================================================
// CONFIGURATION LOADER
// ==================================================

async function loadConfig() {
  const content = await fs.readFile(
    CONFIG_PATH,
    "utf8"
  );

  const config = JSON.parse(content);

  if (config.owner !== OWNER) {
    throw new Error("Unexpected repository owner.");
  }

  if (!Array.isArray(config.projects)) {
    throw new Error("Invalid projects configuration.");
  }

  const projects = config.projects.filter(
    (project) => project.enabled === true
  );

  const names = new Set();

  for (const project of projects) {
    if (
      typeof project.repository !== "string" ||
      !/^[a-zA-Z0-9_.-]+$/.test(project.repository) ||
      [".", ".."].includes(project.repository)
    ) {
      throw new Error("Invalid repository name.");
    }

    const name = project.repository.toLowerCase();

    if (names.has(name)) {
      throw new Error(`Duplicate project: ${name}`);
    }

    names.add(name);
  }

  return projects;
}

// ==================================================
// GITHUB API
// ==================================================

async function getRepository(repository) {
  const url =
    `${API_URL}/repos/` +
    `${encodeURIComponent(OWNER)}/` +
    `${encodeURIComponent(repository)}`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "github-profile-projects",
    },
    signal: AbortSignal.timeout(30000),
    redirect: "error",
  });

  if (!response.ok) {
    throw new Error(
      `Failed to fetch ${repository}: ${response.status}`
    );
  }

  const data = await response.json();

  if (data.private) {
    throw new Error(
      `Private repository cannot be published: ${repository}`
    );
  }

  return data;
}

// ==================================================
// SVG UTILITIES
// ==================================================

function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function truncate(value, maxLength) {
  const characters = Array.from(String(value ?? ""));

  return characters.length > maxLength
    ? characters.slice(0, maxLength - 1).join("") + "…"
    : characters.join("");
}

function wrapText(value, maxLength = 48, maxLines = 3) {
  const words = String(value ?? "")
    .trim()
    .split(/\s+/);

  const lines = [];
  let current = "";

  for (const rawWord of words) {
    const word = truncate(rawWord, maxLength);

    const next = current
      ? `${current} ${word}`
      : word;

    if (next.length > maxLength && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }

  if (current) {
    lines.push(current);
  }

  if (lines.length > maxLines) {
    return [
      ...lines.slice(0, maxLines - 1),
      truncate(
        lines.slice(maxLines - 1).join(" "),
        maxLength
      ),
    ];
  }

  return lines;
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  });
}

function formatDate(value) {
  if (!value) return "Unknown";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return date.toISOString().slice(0, 10);
}

function text(
  x,
  y,
  value,
  {
    size = 13,
    color = THEME.text,
    weight = 400,
    anchor = "start",
  } = {}
) {
  return `
    <text
      x="${x}"
      y="${y}"
      font-size="${size}"
      fill="${color}"
      font-weight="${weight}"
      text-anchor="${anchor}"
    >${escapeXml(value)}</text>
  `;
}

// ==================================================
// SVG ICONS
// ==================================================

function repositoryIcon(x, y) {
  return `
    <g
      transform="translate(${x}, ${y})"
      fill="none"
      stroke="${THEME.accent}"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect x="1" y="1" width="13" height="16" rx="2"/>
      <path d="M4 13 H14"/>
      <path d="M5 1 V13"/>
    </g>
  `;
}

function starIcon(x, y) {
  return `
    <g transform="translate(${x}, ${y})">
      <path
        d="M8 1 L10 6 L15 6 L11 9.5
           L12.5 15 L8 12 L3.5 15
           L5 9.5 L1 6 L6 6 Z"
        fill="none"
        stroke="${THEME.muted}"
        stroke-width="1.2"
        stroke-linejoin="round"
      />
    </g>
  `;
}

function forkIcon(x, y) {
  return `
    <g
      transform="translate(${x}, ${y})"
      fill="none"
      stroke="${THEME.muted}"
      stroke-width="1.3"
    >
      <circle cx="3" cy="3" r="2"/>
      <circle cx="13" cy="3" r="2"/>
      <circle cx="8" cy="14" r="2"/>
      <path d="M3 5 V7 Q3 9 8 9"/>
      <path d="M13 5 V7 Q13 9 8 9"/>
      <path d="M8 9 V12"/>
    </g>
  `;
}

// ==================================================
// GENERATE PROJECT CARD
// ==================================================

function generateProjectSvg(project, repository) {
  const width = 440;
  const height = 210;

  const title = truncate(
    project.title || repository.name,
    35
  );

  const description =
    project.description ||
    repository.description ||
    "No description available.";

  const descriptionLines = wrapText(
    description,
    48,
    3
  );

  const language =
    repository.language || "Not detected";

  const languageColor =
    LANGUAGE_COLORS[language] || THEME.muted;

  const category = truncate(
    project.category || "Software Engineering",
    38
  );

  const categoryWidth = Math.min(
    400,
    category.length * 6.5 + 20
  );

  const descriptionContent = descriptionLines
    .map((line, index) =>
      text(22, 68 + index * 20, line, {
        size: 13,
      })
    )
    .join("");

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

    ${repositoryIcon(22, 20)}

    ${text(47, 35, title, {
      size: 18,
      weight: 600,
      color: THEME.title,
    })}

    ${descriptionContent}

    <rect
      x="22"
      y="124"
      width="${categoryWidth}"
      height="23"
      rx="5"
      fill="${THEME.categoryBackground}"
    />

    ${text(32, 140, category, {
      size: 11,
      color: THEME.accent,
      weight: 500,
    })}

    <line
      x1="22"
      y1="159"
      x2="${width - 22}"
      y2="159"
      stroke="${THEME.border}"
    />

    <circle
      cx="28"
      cy="179"
      r="5"
      fill="${languageColor}"
    />

    ${text(40, 183, truncate(language, 18), {
      size: 12,
      color: THEME.muted,
    })}

    ${starIcon(260, 171)}

    ${text(
      282,
      183,
      formatNumber(repository.stargazers_count),
      {
        size: 12,
        color: THEME.muted,
      }
    )}

    ${forkIcon(350, 171)}

    ${text(
      372,
      183,
      formatNumber(repository.forks_count),
      {
        size: 12,
        color: THEME.muted,
      }
    )}

    ${text(
      22,
      200,
      `Updated: ${formatDate(repository.pushed_at)}`,
      {
        size: 10,
        color: THEME.muted,
      }
    )}

  </g>
</svg>
  `.trim();
}

// ==================================================
// MAIN EXECUTION
// ==================================================

async function main() {
  console.log("Generating featured project cards...");

  const projects = await loadConfig();

  await fs.mkdir(OUTPUT_DIR, {
    recursive: true,
  });

  for (const project of projects) {
    console.log(
      `Fetching repository: ${project.repository}`
    );

    const repository = await getRepository(
      project.repository
    );

    const svg = generateProjectSvg(
      project,
      repository
    );

    const filename =
      `${project.repository.toLowerCase()}.svg`;

    await fs.writeFile(
      path.join(OUTPUT_DIR, filename),
      svg,
      "utf8"
    );

    console.log(`Generated: ${filename}`);
  }

  console.log(
    `Successfully generated ${projects.length} project cards.`
  );
}

main().catch((error) => {
  console.error(
    "Project generation failed:",
    error.message
  );

  process.exitCode = 1;
});
