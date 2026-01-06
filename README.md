# PDF Editor - Electron App

A modern Electron application for viewing and editing PDF files with annotation capabilities.

## Features

- 📄 **PDF Viewing**: View PDF files with smooth scrolling and zoom controls
- ✏️ **Text Annotations**: Add text annotations to PDF pages
- 🖍️ **Drawing Tools**: Draw freehand annotations on PDFs
- 🎨 **Highlighting**: Highlight important sections
- 💾 **Save & Export**: Save edited PDFs with your annotations
- ⌨️ **Keyboard Shortcuts**: Quick access to common functions

## Installation

1. Install dependencies:
```bash
npm install
```

## Usage

### Development Mode

Run the app in development mode (with DevTools):
```bash
npm run dev
```

### Production Mode

Run the app normally:
```bash
npm start
```

## Keyboard Shortcuts

- `Ctrl/Cmd + O`: Open PDF file
- `Ctrl/Cmd + S`: Save PDF
- `Ctrl/Cmd + Shift + S`: Save PDF As
- `←` / `→`: Navigate between pages
- `+` / `-`: Zoom in/out

## Tools

- **Text Tool**: Click on the PDF to add text annotations
- **Highlight Tool**: Highlight sections (coming soon)
- **Draw Tool**: Draw freehand annotations
- **Erase Tool**: Erase annotations

## Technologies

- **Electron**: Desktop application framework
- **PDF.js**: PDF rendering library
- **PDF-lib**: PDF manipulation library

## Notes

This is a basic implementation. For production use, you may want to add:
- Multi-page annotation support
- More annotation types (shapes, stamps, etc.)
- Undo/redo functionality
- Better text positioning
- Annotation persistence across pages
- Export options (images, etc.)

