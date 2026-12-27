import { createApp } from 'vue';
import App from './App.vue';
import './style.scss';
// Loaded last: it refines the hardware drawn in style.scss and in the components.
import './amp.css';

createApp(App).mount('#app');
