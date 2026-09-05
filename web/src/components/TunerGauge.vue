<template>
  <div class="gauge" :class="{ 'gauge--live': cents !== null, 'gauge--true': inTune }">
    <svg class="gauge__face" viewBox="0 0 240 148" role="img" :aria-label="ariaLabel">
      <defs>
        <radialGradient id="tuner-face" cx="50%" cy="82%" r="78%">
          <stop offset="0%" stop-color="var(--tuner-face-hi)" />
          <stop offset="100%" stop-color="var(--tuner-face-lo)" />
        </radialGradient>
      </defs>

      <!-- Dial plate. -->
      <path :d="facePath" fill="url(#tuner-face)" stroke="var(--tuner-bezel)" stroke-width="2" />

      <!-- The band a string is allowed to sit in. -->
      <path
        :d="arcPath(-IN_TUNE_CENTS, IN_TUNE_CENTS, 88)"
        class="gauge__band"
        fill="none"
        stroke-width="12"
        stroke-linecap="butt"
      />

      <!-- Engraved scale. -->
      <g class="gauge__ticks">
        <line
          v-for="tick in ticks"
          :key="tick.cents"
          :x1="tick.x1"
          :y1="tick.y1"
          :x2="tick.x2"
          :y2="tick.y2"
          :class="{ 'gauge__tick--major': tick.major, 'gauge__tick--centre': tick.cents === 0 }"
        />
      </g>
      <text
        v-for="label in labels"
        :key="label.cents"
        class="gauge__numeral"
        :x="label.x"
        :y="label.y"
      >
        {{ label.text }}
      </text>

      <!-- Needle. Transformed rather than redrawn, so it can be transitioned. -->
      <g class="gauge__needle" :style="{ transform: `rotate(${angle}deg)` }">
        <polygon points="120,32 123.4,124 116.6,124" />
        <circle class="gauge__counterweight" cx="120" cy="132" r="7" />
      </g>

      <circle class="gauge__pivot" cx="120" cy="124" r="9" />
      <circle class="gauge__pivot-cap" cx="120" cy="124" r="3.4" />
    </svg>

    <!-- Which way to turn the peg. -->
    <span class="gauge__arrow gauge__arrow--flat jewel-lamp" :class="{ 'jewel-lamp--lit': isFlat }" aria-hidden="true" />
    <span class="gauge__arrow gauge__arrow--sharp jewel-lamp" :class="{ 'jewel-lamp--lit': isSharp }" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  /** How far off the target the note is, or null when nothing is being heard. */
  cents: number | null;
  /** Half-width of the band that counts as tuned. */
  tolerance: number;
  ariaLabel: string;
}>();

/** Full-scale deflection. Beyond this a string is being retuned, not tuned. */
const SCALE_CENTS = 50;
/** Sweep of the needle at full scale, each way. */
const SCALE_DEGREES = 60;
const CX = 120;
const CY = 124;
const R = 100;

const IN_TUNE_CENTS = computed(() => props.tolerance);

const angle = computed(() => {
  const value = props.cents ?? 0;
  const clamped = Math.max(-SCALE_CENTS, Math.min(SCALE_CENTS, value));
  return (clamped / SCALE_CENTS) * SCALE_DEGREES;
});

const inTune = computed(() => props.cents !== null && Math.abs(props.cents) <= props.tolerance);
const isFlat = computed(() => props.cents !== null && props.cents < -props.tolerance);
const isSharp = computed(() => props.cents !== null && props.cents > props.tolerance);

function pointAt(cents: number, radius: number) {
  const radians = ((cents / SCALE_CENTS) * SCALE_DEGREES * Math.PI) / 180;
  return {
    x: CX + radius * Math.sin(radians),
    y: CY - radius * Math.cos(radians)
  };
}

function arcPath(fromCents: number, toCents: number, radius: number): string {
  const from = pointAt(fromCents, radius);
  const to = pointAt(toCents, radius);
  return `M ${from.x.toFixed(2)} ${from.y.toFixed(2)} A ${radius} ${radius} 0 0 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
}

/** Dial plate: the arc, closed back to the pivot. */
const facePath = computed(() => {
  const from = pointAt(-SCALE_CENTS - 6, R + 8);
  const to = pointAt(SCALE_CENTS + 6, R + 8);
  return `M ${CX} ${CY} L ${from.x.toFixed(2)} ${from.y.toFixed(2)} A ${R + 8} ${R + 8} 0 0 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)} Z`;
});

const ticks = computed(() =>
  Array.from({ length: 21 }, (_, i) => {
    const cents = -SCALE_CENTS + i * 5;
    const major = cents % 25 === 0;
    const outer = pointAt(cents, R);
    const inner = pointAt(cents, major ? R - 16 : R - 9);
    return { cents, major, x1: outer.x, y1: outer.y, x2: inner.x, y2: inner.y };
  })
);

const labels = computed(() =>
  [-50, -25, 0, 25, 50].map((cents) => {
    const point = pointAt(cents, R - 30);
    return { cents, x: point.x, y: point.y + 4, text: cents === 0 ? '0' : String(Math.abs(cents)) };
  })
);
</script>

<style scoped>
.gauge {
  position: relative;
  width: 100%;
  max-width: 340px;
  margin: 0 auto;
}

.gauge__face {
  display: block;
  width: 100%;
  height: auto;
  filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.45));
}

/* The tolerance band: patina until a string lands in it, then lit. */
.gauge__band {
  stroke: var(--tuner-band);
  opacity: 0.45;
  transition: opacity 160ms ease, stroke 160ms ease;
}

.gauge--true .gauge__band {
  stroke: var(--tuner-band-true);
  opacity: 1;
}

.gauge__ticks line {
  stroke: var(--tuner-tick);
  stroke-width: 1.6;
}

.gauge__ticks line.gauge__tick--major {
  stroke: var(--accent);
  stroke-width: 2.6;
}

.gauge__ticks line.gauge__tick--centre {
  stroke: var(--accent-strong);
  stroke-width: 3.4;
}

.gauge__numeral {
  fill: var(--tuner-tick);
  font-family: var(--font-stamp);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-anchor: middle;
}

.gauge__needle {
  transform-origin: 120px 124px;
  transition: transform 110ms cubic-bezier(0.22, 1, 0.36, 1);
  fill: var(--tuner-needle);
  opacity: 0.35;
}

.gauge--live .gauge__needle {
  opacity: 1;
}

.gauge--true .gauge__needle {
  fill: var(--tuner-needle-true);
}

.gauge__counterweight {
  fill: var(--tuner-needle);
}

.gauge--true .gauge__counterweight {
  fill: var(--tuner-needle-true);
}

.gauge__pivot {
  fill: var(--m-brass-500);
  stroke: var(--accent-dark);
  stroke-width: 1.5;
}

.gauge__pivot-cap {
  fill: var(--m-brass-200);
  opacity: 0.75;
}

/* Flat on the left, sharp on the right — the side the peg has to move. */
.gauge__arrow {
  position: absolute;
  bottom: 6%;
  width: 20px;
  height: 20px;
}

.gauge__arrow--flat {
  left: 2%;
}

.gauge__arrow--sharp {
  right: 2%;
}

@media (max-width: 640px) {
  .gauge__arrow {
    width: 16px;
    height: 16px;
  }
}
</style>
