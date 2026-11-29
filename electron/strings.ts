// The desktop app's own text: its menu and its error dialogs, per language. The page has the rest
// (client/js/locales/). The language is the page's (reported through bridge.ts); until the page
// has reported one, the system's.

export interface AppText {
  file: string;
  showSettingsFile: string;
  showLog: string;
  view: string;
  testingPanel: string;
  language: string;
  openInBrowser: string;
  /** Labels of Electron's standard items (roles); left out, Electron's own (English) are used. */
  roles?: Partial<Record<'quit' | 'reload' | 'toggleDevTools' | 'resetZoom' | 'zoomIn' | 'zoomOut' | 'togglefullscreen', string>>;
  serverStopped: string;
  couldNotStart: string;
  seeLog: (path: string) => string;
  close: string;
  showLogButton: string;
}

const en: AppText = {
  file: 'File',
  showSettingsFile: 'Show settings file',
  showLog: 'Show log',
  view: 'View',
  testingPanel: 'Testing panel',
  language: 'Language',
  openInBrowser: 'Open in browser',
  serverStopped: 'The server stopped unexpectedly.',
  couldNotStart: 'SimRail Controllers could not start.',
  seeLog: (path) => `See the log: ${path}`,
  close: 'Close',
  showLogButton: 'Show log',
};

const ru: AppText = {
  file: 'Файл',
  showSettingsFile: 'Показать файл настроек',
  showLog: 'Показать журнал',
  view: 'Вид',
  testingPanel: 'Панель тестирования',
  language: 'Язык',
  openInBrowser: 'Открыть в браузере',
  roles: {
    quit: 'Выход',
    reload: 'Перезагрузить',
    toggleDevTools: 'Инструменты разработчика',
    resetZoom: 'Исходный масштаб',
    zoomIn: 'Увеличить',
    zoomOut: 'Уменьшить',
    togglefullscreen: 'Во весь экран',
  },
  serverStopped: 'Сервер неожиданно остановился.',
  couldNotStart: 'Не удалось запустить SimRail Controllers.',
  seeLog: (path) => `Подробности в журнале: ${path}`,
  close: 'Закрыть',
  showLogButton: 'Показать журнал',
};

const TEXTS: Record<string, AppText> = { en, ru };

/** The text for a language ("ru", "ru-RU"), English for the ones there is none for. */
export function appText(language: string): AppText {
  return TEXTS[language.toLowerCase().split('-')[0]!] ?? en;
}
