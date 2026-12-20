<script setup lang="ts">
import { ref } from "vue";
const count = ref(0);
</script>
<template>
  <main :style="{ padding: '36px', gap: '16px' }">
    <header :style="{ color: '#187152', fontSize: '15px' }">
      Mystic / VUE
    </header>
    <div :style="{ fontSize: '32px' }">Focus sessions</div>
    <section
      :style="{
        padding: '24px',
        background: '#193b33',
        borderRadius: '18px',
        color: '#ffffff',
        gap: '4px',
      }"
    >
      <div :style="{ color: '#b2deca' }">Completed today</div>
      <div :style="{ fontSize: '48px' }">
        {{ String(count).padStart(2, "0") }}
      </div>
    </section>
    <div :style="{ display: 'flex', flexDirection: 'row', gap: '12px' }">
      <button
        :style="{
          padding: '16px',
          background: '#b5ee88',
          borderRadius: '12px',
        }"
        @click="count++"
      >
        + Add session
      </button>
      <button
        :style="{
          padding: '16px',
          background: '#e1e7df',
          borderRadius: '12px',
        }"
        @click="count = 0"
      >
        Reset
      </button>
    </div>
  </main>
</template>
