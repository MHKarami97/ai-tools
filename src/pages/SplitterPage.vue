<script setup lang="ts">
import SplitterPanel from '@/components/SplitterPanel.vue'
import ToolTabs from '@/components/ToolTabs.vue'
</script>

<template>
  <ToolTabs kind="splitter" history-title="تاریخچه جداسازی" source-label="فایل اصلی">
    <SplitterPanel />
  </ToolTabs>
</template>
