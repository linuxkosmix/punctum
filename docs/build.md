# Сборка Punctum на Linux x86_64

Используется штатная система `mach` из закреплённого архива Mozilla. Требуются Python 3.11+, Git, make, pkg-config, curl, patch, интернет, минимум 30 ГБ диска и 8 ГБ RAM. Все команды начинаются из корня репозитория.

## Подготовка исходников

Версия и контрольная сумма ниже соответствуют [upstream.lock.json](../upstream.lock.json). Перед распаковкой обязательно проверьте SHA-256; при несовпадении остановитесь.

```sh
mkdir -p .cache upstream
curl --fail --location --output .cache/firefox-161.0.1.source.tar.xz \
  https://archive.mozilla.org/pub/firefox/releases/161.0.1/source/firefox-161.0.1.source.tar.xz
printf '%s  %s\n' \
  '6b87d451c34a5d9887ba8943fd422b41178c0ec8e7fe5e06e96a9d7689947967' \
  '.cache/firefox-161.0.1.source.tar.xz' | sha256sum --check
```

Следующие команды выполняются один раз на свежем дереве исходников. Патч не нужно применять повторно к уже подготовленному дереву. Если пробное применение завершилось ошибкой, сначала выясните причину.

```sh
tar -xJf .cache/firefox-161.0.1.source.tar.xz -C upstream
patch --dry-run --fuzz=0 --directory upstream/firefox-161.0.1 --strip=1 \
  < patches/punctum-integration.patch
patch --fuzz=0 --directory upstream/firefox-161.0.1 --strip=1 \
  < patches/punctum-integration.patch
cp -a upstream/firefox-161.0.1/browser/branding/unofficial \
  upstream/firefox-161.0.1/browser/branding/punctum
cp -a browser/. upstream/firefox-161.0.1/browser/
```

Брендинг использует структуру `unofficial` Mozilla; собственные локализации, имя и ресурсы Punctum заменяют соответствующие файлы. В репозитории сохранены используемые PNG/SVG, поэтому генератор иконок не требуется. `moz.build`, `jar.mn`, `configure.sh` и `mozconfig` являются описаниями компонентов для системы Mozilla.

## Bootstrap и компиляция

Из корня репозитория:

```sh
export PUNCTUM_ROOT="$PWD"
export MOZBUILD_STATE_PATH="$PUNCTUM_ROOT/.mozbuild"
export MOZCONFIG="$PUNCTUM_ROOT/mozconfig"
export XDG_CACHE_HOME="$PUNCTUM_ROOT/.cache"
export PATH="$HOME/.cargo/bin:$PATH"
cd upstream/firefox-161.0.1
./mach --no-interactive bootstrap --application-choice browser \
  --no-system-changes --no-agentic-tools
./mach --no-interactive build
./mach --no-interactive run
```

Bootstrap загружает инструменты Mozilla в `.mozbuild/` и может установить Rust в пользовательские `~/.cargo/` и `~/.rustup/`. Флаг `--no-system-changes` запрещает установку системных пакетов через bootstrap; при недостающих зависимостях следуйте диагностике `mach`. `--enable-bootstrap` в `mozconfig` разрешает использовать инструменты Mozilla и Linux sysroot.

Результат — `obj-punctum/dist/bin/punctum` с собственными библиотеками Gecko. Количество параллельных заданий задаёт `MOZ_PARALLEL_BUILD` в `mozconfig`.

## Повторная сборка и архив

После изменений переносите актуальные файлы из корневого `browser/` поверх подготовленного дерева Mozilla. Для изменений JS/CSS используйте `./mach --no-interactive build faster` из каталога исходников Mozilla; изменения точек интеграции требуют проверки патча и полной сборки.

`./mach --no-interactive package` создаёт архив приложения в `obj-punctum/dist/`. Перед распространением выпуска выполните [условия лицензирования](licensing.md), в том числе предоставьте полные соответствующие исходники и лицензионные уведомления.
