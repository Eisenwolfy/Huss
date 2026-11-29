import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { geoNaturalEarth1, geoPath } from "d3-geo";
import countries from "i18n-iso-countries";
import { feature } from "topojson-client";

const require = createRequire(import.meta.url);

const WIDTH = 1000;
const HEIGHT = 500;

const codeByName = { Kosovo: "XK" };

function load(resolution) {
  const topology = require(`world-atlas/countries-${resolution}.json`);
  return feature(topology, topology.objects.countries)
    .features.map((item) => ({
      ...item,
      code:
        (item.id && countries.numericToAlpha2(item.id)) || codeByName[item.properties.name] || null,
    }))
    .filter((item) => item.code !== "AQ");
}

const coarse = load("110m");
const fine = load("50m");

const projection = geoNaturalEarth1().fitExtent(
  [
    [6, 6],
    [WIDTH - 6, HEIGHT - 6],
  ],
  { type: "FeatureCollection", features: coarse },
);
const round = (value) => Math.round(value * 10) / 10;

function build(features, digits) {
  const path = geoPath(projection).digits(digits);

  function mainland(geometry) {
    const polygons =
      geometry.type === "MultiPolygon"
        ? geometry.coordinates.map((coordinates) => ({ type: "Polygon", coordinates }))
        : [geometry];
    return polygons.reduce((best, polygon) =>
      path.area(polygon) > path.area(best) ? polygon : best,
    );
  }

  return {
    width: WIDTH,
    height: HEIGHT,
    countries: features
      .map((item) => {
        const d = path(item);
        if (!d) return null;
        const main = mainland(item.geometry);
        const [[x0, y0], [x1, y1]] = path.bounds(main);
        const [[bx0, by0], [bx1, by1]] = path.bounds(item);
        const [cx, cy] = path.centroid(main);
        return {
          code: item.code,
          d,
          box: [x0, y0, x1, y1].map(round),
          bounds: [bx0, by0, bx1, by1].map(round),
          center: [round(cx), round(cy)],
        };
      })
      .filter(Boolean),
  };
}

for (const [name, features, digits] of [
  ["world-110m", coarse, 1],
  ["world-50m", fine, 2],
]) {
  const output = JSON.stringify(build(features, digits));
  writeFileSync(new URL(`../public/map/${name}.json`, import.meta.url), output);
  console.log(`${name}: ${JSON.parse(output).countries.length} shapes, ${Math.round(output.length / 1024)} KB`);
}
