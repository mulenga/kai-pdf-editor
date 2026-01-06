const { ipcRenderer } = require('electron');

// Set up PDF.js worker
if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
} else {
    console.error('PDF.js library not loaded!');
}

// State
let currentPdf = null;
let currentPage = 1;
let totalPages = 0;
let zoomLevel = 1.0; // Zoom level - enabled in Read mode only
let currentTool = 'read';
let annotations = {}; // Store drawings by page: { pageNum: [{type: 'draw', path: [...], color, width}] }
let currentDrawingPath = []; // Store current drawing path
let currentFilePath = null;
let pdfDoc = null;
let pdfLibDoc = null; // PDF-lib document for editing
let textItems = {}; // Store text items by page: { pageNum: [{text, x, y, width, height, fontSize, fontName}] }
let textEdits = {}; // Store text edits: { pageNum: [{originalText, newText, x, y, ...}] }
let imageEdits = {}; // Store image edits: { pageNum: [{x, y, width, height, imageBytes, imageType}] }
let currentViewport = null; // Store current viewport for zoom calculations
let newTextProperties = null; // Store font properties for new text being added
let newTextClickPosition = null; // Store click position for new text
let selectedImageFile = null; // Store selected image file for placement
let fontCache = {}; // Cache embedded fonts: { fontName: PDFFont }

// Canvas for annotations
const annotationCanvas = document.getElementById('annotationCanvas');
const ctx = annotationCanvas.getContext('2d');
let isDrawing = false;
let lastX = 0;
let lastY = 0;
let points = []; // Store points for smooth curve drawing
let lastTime = 0; // For speed-based line width
let lastPoint = null; // Last point for smoothing
let highlightStartX = 0; // Highlight start position
let highlightStartY = 0;

// Undo/Redo stacks
let undoStack = []; // Stack of actions that can be undone
let redoStack = []; // Stack of actions that can be redone
const MAX_UNDO_STACK = 50; // Limit stack size

// DOM Elements
const pdfViewer = document.getElementById('pdfViewer');
const pdfContainer = document.getElementById('pdfContainer');
const emptyState = document.getElementById('emptyState');
const pageInfo = document.getElementById('pageInfo');
const prevPageBtn = document.getElementById('prevPageBtn');
const nextPageBtn = document.getElementById('nextPageBtn');
const openBtn = document.getElementById('openBtn');
if (!openBtn) {
    console.error('Open button not found!');
}
const saveBtn = document.getElementById('saveBtn');
const saveAsBtn = document.getElementById('saveAsBtn');
const openEmptyBtn = document.getElementById('openEmptyBtn');
const readToolBtn = document.getElementById('readToolBtn');
const textToolBtn = document.getElementById('textToolBtn');
const highlightToolBtn = document.getElementById('highlightToolBtn');
const drawToolBtn = document.getElementById('drawToolBtn');
const eraseToolBtn = document.getElementById('eraseToolBtn');
const imageToolBtn = document.getElementById('imageToolBtn');
const colorPicker = document.getElementById('colorPicker');
const strokeWidth = document.getElementById('strokeWidth');
const strokeWidthValue = document.getElementById('strokeWidthValue');
const textModal = document.getElementById('textModal');
const textModalTitle = document.getElementById('textModalTitle');
const textInput = document.getElementById('textInput');
const editModeIndicator = document.getElementById('editModeIndicator');
const textAddBtn = document.getElementById('textAddBtn');
const textCancelBtn = document.getElementById('textCancelBtn');
const fontSelector = document.getElementById('fontSelector');
const fontSelectorContainer = document.getElementById('fontSelectorContainer');
const fontPreview = document.getElementById('fontPreview');
const fontPreviewText = document.getElementById('fontPreviewText');
const zoomControls = document.getElementById('zoomControls');
const zoomOutBtn = document.getElementById('zoomOutBtn');
const zoomInBtn = document.getElementById('zoomInBtn');
const zoomLevelDisplay = document.getElementById('zoomLevel');
const fitWidthBtn = document.getElementById('fitWidthBtn');
const fitPageBtn = document.getElementById('fitPageBtn');
const textOverlay = document.getElementById('textOverlay');
const undoBtn = document.getElementById('undoBtn');
const redoBtn = document.getElementById('redoBtn');
const cursorPreview = document.getElementById('cursorPreview');

// Function to update font preview based on selected font
function updateFontPreview() {
    if (!fontPreview || !fontPreviewText || !fontSelector) return;
    
    const selectedFont = fontSelector.value;
    const previewElement = fontPreviewText;
    
    // Map pdf-lib font names to CSS font families and styles
    let fontFamily = 'Helvetica Neue, Arial, sans-serif';
    let fontWeight = 'normal';
    let fontStyle = 'normal';
    
    if (selectedFont.includes('Helvetica')) {
        fontFamily = 'Helvetica Neue, Arial, sans-serif';
    } else if (selectedFont.includes('Times')) {
        fontFamily = 'Times New Roman, Times, serif';
    } else if (selectedFont.includes('Courier')) {
        fontFamily = 'Courier New, Courier, monospace';
    }
    
    if (selectedFont.includes('Bold')) {
        fontWeight = 'bold';
    }
    
    if (selectedFont.includes('Oblique') || selectedFont.includes('Italic')) {
        fontStyle = 'italic';
    }
    
    // Apply styles to preview
    previewElement.style.fontFamily = fontFamily;
    previewElement.style.fontWeight = fontWeight;
    previewElement.style.fontStyle = fontStyle;
    previewElement.style.fontSize = '16px';
    
    // Update preview text to show current input text if available
    if (textInput && textInput.value.trim()) {
        previewElement.textContent = textInput.value.substring(0, 50) + (textInput.value.length > 50 ? '...' : '');
    } else {
        previewElement.textContent = 'The quick brown fox jumps over the lazy dog';
    }
}

// Update font preview when font selector changes
if (fontSelector) {
    fontSelector.addEventListener('change', () => {
        updateFontPreview();
    });
}

// Update preview when text input changes
if (textInput) {
    textInput.addEventListener('input', () => {
        updateFontPreview();
    });
}

// Handle paste events to preserve formatting while maintaining PDF font
textInput.addEventListener('paste', (e) => {
    e.preventDefault();
    
    // Get pasted content
    const pastedText = (e.clipboardData || window.clipboardData).getData('text/plain');
    
    // If we're adding new text, detect font properties from nearby text
    if (!currentEditingTextItem && newTextProperties) {
        // Use detected font properties
        const fontSize = parseFloat(newTextFontSize.value) || newTextProperties.fontSize || 16;
        newTextFontSize.value = fontSize;
        newTextFontSizeDisplay.textContent = fontSize + 'pt';
    }
    
    // Insert pasted text at cursor position
    const start = textInput.selectionStart;
    const end = textInput.selectionEnd;
    const currentText = textInput.value;
    
    // Insert pasted text, preserving line breaks
    textInput.value = currentText.substring(0, start) + pastedText + currentText.substring(end);
    
    // Set cursor position after pasted text
    const newCursorPos = start + pastedText.length;
    textInput.setSelectionRange(newCursorPos, newCursorPos);
    
    // Trigger input event to update any listeners
    textInput.dispatchEvent(new Event('input'));
});
const newTextControls = document.getElementById('newTextControls');
const newTextFontSize = document.getElementById('newTextFontSize');
const newTextFontSizeDisplay = document.getElementById('newTextFontSizeDisplay');
let currentEditingTextItem = null;

// Event Listeners
if (openBtn) {
    openBtn.addEventListener('click', async () => {
        try {
            console.log('Open button clicked');
            const result = await ipcRenderer.invoke('open-file-dialog');
            console.log('File dialog result:', result);
            if (result && result.success && result.filePath) {
                await loadPdf(result.filePath);
            } else if (result && !result.success) {
                console.log('User cancelled file selection');
            } else {
                console.log('No file selected or dialog was cancelled');
            }
        } catch (error) {
            console.error('Error opening file dialog:', error);
            alert('Error opening file: ' + error.message);
        }
    });
} else {
    console.error('Cannot add event listener: openBtn is null');
}

openEmptyBtn.addEventListener('click', async () => {
    const result = await ipcRenderer.invoke('open-file-dialog');
    if (result.success) {
        await loadPdf(result.filePath);
    }
});

saveBtn.addEventListener('click', async () => {
    try {
        if (currentFilePath) {
            console.log('Save button clicked, saving to:', currentFilePath);
            await savePdf(currentFilePath);
        } else {
            alert('No file is currently open. Please open a PDF file first.');
        }
    } catch (error) {
        console.error('Error in save button handler:', error);
        alert('Error saving PDF: ' + error.message);
    }
});

saveAsBtn.addEventListener('click', async () => {
    try {
        console.log('Save As button clicked');
        const result = await ipcRenderer.invoke('save-file-dialog');
        console.log('Save file dialog result:', result);
        if (result && result.success) {
            await savePdf(result.filePath);
        } else if (result && !result.success) {
            console.log('User cancelled save file dialog');
        }
    } catch (error) {
        console.error('Error in save as button handler:', error);
        alert('Error saving PDF: ' + error.message);
    }
});

prevPageBtn.addEventListener('click', async () => {
    if (currentPage > 1) {
        currentPage--;
        await renderPage(currentPage);
        updatePageInfo();
    }
});

nextPageBtn.addEventListener('click', async () => {
    if (currentPage < totalPages) {
        currentPage++;
        await renderPage(currentPage);
        updatePageInfo();
    }
});

// Zoom functionality - enabled in Read mode only
function updateZoomDisplay() {
    if (zoomLevelDisplay) {
        zoomLevelDisplay.textContent = Math.round(zoomLevel * 100) + '%';
    }
}

function applyZoom(newZoomLevel) {
    zoomLevel = Math.max(0.25, Math.min(3.0, newZoomLevel)); // Clamp between 25% and 300%
    updateZoomDisplay();
    if (pdfDoc && currentPage) {
        renderPage(currentPage);
    }
}

// Zoom event listeners
if (zoomOutBtn) {
    zoomOutBtn.addEventListener('click', () => {
        if (currentTool === 'read') {
            applyZoom(zoomLevel - 0.1);
        }
    });
}

if (zoomInBtn) {
    zoomInBtn.addEventListener('click', () => {
        if (currentTool === 'read') {
            applyZoom(zoomLevel + 0.1);
        }
    });
}

if (fitWidthBtn) {
    fitWidthBtn.addEventListener('click', async () => {
        if (currentTool === 'read' && pdfDoc && currentViewport) {
            const containerWidth = pdfContainer.clientWidth - 60; // Account for padding
            const scale = containerWidth / currentViewport.width;
            applyZoom(scale);
        }
    });
}

if (fitPageBtn) {
    fitPageBtn.addEventListener('click', async () => {
        if (currentTool === 'read' && pdfDoc && currentViewport) {
            const containerWidth = pdfContainer.clientWidth - 60;
            const containerHeight = pdfContainer.clientHeight - 60;
            const scaleX = containerWidth / currentViewport.width;
            const scaleY = containerHeight / currentViewport.height;
            applyZoom(Math.min(scaleX, scaleY));
        }
    });
}

// Initialize zoom display
updateZoomDisplay();

// Tool selection
readToolBtn.addEventListener('click', () => setTool('read'));
textToolBtn.addEventListener('click', () => setTool('text'));
highlightToolBtn.addEventListener('click', () => setTool('highlight'));
drawToolBtn.addEventListener('click', () => setTool('draw'));
eraseToolBtn.addEventListener('click', () => setTool('erase'));

// Undo/Redo functionality
function updateUndoRedoButtons() {
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
}

function pushToUndoStack(action) {
    undoStack.push(action);
    if (undoStack.length > MAX_UNDO_STACK) {
        undoStack.shift(); // Remove oldest action
    }
    redoStack = []; // Clear redo stack when new action is performed
    updateUndoRedoButtons();
}

function undo() {
    if (undoStack.length === 0) return;
    
    const action = undoStack.pop();
    
    switch (action.type) {
        case 'draw':
        case 'highlight':
            // Remove the annotation from the page
            if (annotations[action.page] && annotations[action.page].length > 0) {
                const removed = annotations[action.page].pop();
                action.data = removed; // Store for redo
            }
            redrawAnnotations();
            break;
        case 'textEdit':
            // Restore original text
            if (textEdits[action.page]) {
                const editIndex = textEdits[action.page].findIndex(e => 
                    e.x === action.data.x && e.y === action.data.y
                );
                if (editIndex !== -1) {
                    action.removedEdit = textEdits[action.page].splice(editIndex, 1)[0];
                }
            }
            // Refresh the page to show changes
            if (currentPage === action.page) {
                renderPage(currentPage);
            }
            break;
        case 'erase':
            // Restore erased content - redraw saved state
            if (action.canvasState) {
                const img = new Image();
                img.onload = () => {
                    ctx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
                    ctx.drawImage(img, 0, 0);
                };
                img.src = action.canvasState;
            }
            break;
    }
    
    redoStack.push(action);
    updateUndoRedoButtons();
}

function redo() {
    if (redoStack.length === 0) return;
    
    const action = redoStack.pop();
    
    switch (action.type) {
        case 'draw':
        case 'highlight':
            // Re-add the annotation
            if (!annotations[action.page]) {
                annotations[action.page] = [];
            }
            if (action.data) {
                annotations[action.page].push(action.data);
            }
            redrawAnnotations();
            break;
        case 'textEdit':
            // Re-apply the text edit
            if (action.removedEdit) {
                if (!textEdits[action.page]) {
                    textEdits[action.page] = [];
                }
                textEdits[action.page].push(action.removedEdit);
            }
            // Refresh the page to show changes
            if (currentPage === action.page) {
                renderPage(currentPage);
            }
            break;
        case 'erase':
            // Re-apply erase by restoring the "after" state
            if (action.canvasStateAfter) {
                const img = new Image();
                img.onload = () => {
                    ctx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
                    ctx.drawImage(img, 0, 0);
                };
                img.src = action.canvasStateAfter;
            }
            break;
    }
    
    undoStack.push(action);
    updateUndoRedoButtons();
}

// Undo/Redo button event listeners
if (undoBtn) {
    undoBtn.addEventListener('click', undo);
}
if (redoBtn) {
    redoBtn.addEventListener('click', redo);
}

// Keyboard shortcuts for undo/redo
document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
    }
});
imageToolBtn.addEventListener('click', () => {
    // Open file picker to select image
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*'; // Accept all image types
    input.onchange = async (e) => {
        const file = e.target.files[0];
        if (file) {
            // Check if it's an image file
            if (!file.type.startsWith('image/')) {
                alert('Please select a valid image file (PNG, JPEG, GIF, WebP, BMP, etc.)');
                return;
            }
            selectedImageFile = file;
            setTool('image');
            alert('Image selected! Click on the PDF to place it.');
        }
    };
    input.click();
});

// Initialize tool state (text tool is default, so zoom should be disabled)
setTool(currentTool);

strokeWidth.addEventListener('input', (e) => {
    strokeWidthValue.textContent = e.target.value + 'px';
});

// Font size control for new text
if (newTextFontSize) {
    newTextFontSize.addEventListener('input', (e) => {
        newTextFontSizeDisplay.textContent = e.target.value + 'pt';
    });
}

// Font size control for new text
if (newTextFontSize) {
    newTextFontSize.addEventListener('input', (e) => {
        newTextFontSizeDisplay.textContent = e.target.value + 'pt';
    });
}

textAddBtn.addEventListener('click', () => {
    const text = textInput.value.trim();
    if (text || currentEditingTextItem) { // Allow empty text for deletion
        if (currentEditingTextItem) {
            // Editing existing text
            const oldText = currentEditingTextItem.textItem.text;
            editTextItem(currentEditingTextItem, text);
            
            // Show visual feedback that text was edited
            if (currentEditingTextItem && currentEditingTextItem.textDiv) {
                const textDiv = currentEditingTextItem.textDiv; // Store reference
                textDiv.classList.remove('editing');
                // Add a temporary highlight to show it was edited
                textDiv.style.background = 'rgba(255, 107, 157, 0.4)';
                setTimeout(() => {
                    // Check if element still exists before accessing
                    if (textDiv && textDiv.parentNode) {
                        textDiv.style.background = '';
                    }
                }, 1000);
            }
            
            console.log(`Text edited: "${oldText}" -> "${text}"`);
        } else {
            // Adding new text
            addTextAnnotation(text);
        }
        textModal.classList.remove('show');
        textInput.value = '';
        textInput.placeholder = 'Enter text here...';
        currentEditingTextItem = null;
    textAddBtn.textContent = '✨ Add';
    newTextControls.style.display = 'none';
    fontSelectorContainer.style.display = 'none';
    newTextProperties = null;
    newTextClickPosition = null;
    }
});

textCancelBtn.addEventListener('click', () => {
    // Remove editing class if editing
    if (currentEditingTextItem && currentEditingTextItem.textDiv) {
        currentEditingTextItem.textDiv.classList.remove('editing');
    }
    textModal.classList.remove('show');
    textInput.value = '';
    textInput.placeholder = 'Enter text here...';
    currentEditingTextItem = null;
    textAddBtn.textContent = '✨ Add';
    newTextControls.style.display = 'none';
    fontSelectorContainer.style.display = 'none'; // Hide font selector for new text (use detected font)
    newTextProperties = null;
    newTextClickPosition = null;
});

// IPC Listeners
ipcRenderer.on('file-opened', async (event, filePath) => {
    await loadPdf(filePath);
});

ipcRenderer.on('save-pdf', async () => {
    if (currentFilePath) {
        await savePdf(currentFilePath);
    }
});

ipcRenderer.on('save-pdf-as', async (event, filePath) => {
    await savePdf(filePath);
});

// Functions
async function loadPdf(filePath) {
    try {
        const result = await ipcRenderer.invoke('read-file', filePath);
        if (!result.success) {
            alert('Error loading PDF: ' + result.error);
            return;
        }

        currentFilePath = filePath;
        const receivedBuffer = result.data;
        
        // Always create a fresh copy of the ArrayBuffer to avoid detached buffer issues
        // ArrayBuffers transferred via IPC can become detached, so we create a new one
        let arrayBuffer;
        try {
            // Try to get the size - this will throw if buffer is detached
            const bufferSize = receivedBuffer.byteLength;
            console.log('Creating fresh ArrayBuffer copy, original size:', bufferSize);
            
            // Create a fresh copy
            arrayBuffer = new ArrayBuffer(bufferSize);
            const sourceView = new Uint8Array(receivedBuffer);
            const targetView = new Uint8Array(arrayBuffer);
            targetView.set(sourceView);
            console.log('Fresh ArrayBuffer created, size:', arrayBuffer.byteLength);
        } catch (error) {
            console.error('ArrayBuffer is detached or invalid:', error);
            throw new Error('Failed to process PDF file: ArrayBuffer is detached. Please try opening the file again.');
        }
        
        // Check if PDF.js is available
        if (typeof pdfjsLib === 'undefined') {
            throw new Error('PDF.js library is not loaded. Please refresh the page.');
        }
        
        // Create a copy for PDF.js
        const pdfJsArrayBuffer = new ArrayBuffer(arrayBuffer.byteLength);
        const pdfJsSource = new Uint8Array(arrayBuffer);
        const pdfJsTarget = new Uint8Array(pdfJsArrayBuffer);
        pdfJsTarget.set(pdfJsSource);
        
        // Load with PDF.js for viewing
        const loadingTask = pdfjsLib.getDocument({ data: pdfJsArrayBuffer });
        pdfDoc = await loadingTask.promise;
        totalPages = pdfDoc.numPages;
        currentPage = 1;
        annotations = {}; // Clear annotations when loading new PDF
        currentDrawingPath = []; // Clear current drawing path
        textItems = {};
        textEdits = {};
        imageEdits = {}; // Clear image edits when loading new PDF
        selectedImageFile = null; // Clear selected image
        fontCache = {}; // Clear font cache when loading new PDF
        
        // Load with PDF-lib for editing (wrap in try-catch in case it fails)
        try {
            // Wait a bit to ensure PDFLib is loaded from CDN
            let attempts = 0;
            while (typeof PDFLib === 'undefined' && attempts < 10) {
                console.log('Waiting for PDFLib to load... attempt', attempts + 1);
                await new Promise(resolve => setTimeout(resolve, 200));
                attempts++;
            }
            
            if (typeof PDFLib === 'undefined') {
                throw new Error('PDF-lib library failed to load from CDN after 2 seconds. Please check your internet connection and refresh the page.');
            }
            
            const { PDFDocument } = PDFLib;
            
            // Create a fresh copy of the ArrayBuffer for pdf-lib
            // This is critical - pdf-lib cannot work with detached ArrayBuffers
            const pdfLibArrayBuffer = new ArrayBuffer(arrayBuffer.byteLength);
            const pdfLibSource = new Uint8Array(arrayBuffer);
            const pdfLibTarget = new Uint8Array(pdfLibArrayBuffer);
            pdfLibTarget.set(pdfLibSource);
            
            console.log('Loading PDF with pdf-lib, arrayBuffer size:', pdfLibArrayBuffer.byteLength);
            pdfLibDoc = await PDFDocument.load(pdfLibArrayBuffer);
            
            // Register fontkit for custom font support
            // Note: In Electron renderer, we may need to load fontkit differently
            try {
                // Try to load fontkit - in Electron with nodeIntegration, require should work
                let fontkit;
                if (typeof require !== 'undefined') {
                    fontkit = require('@pdf-lib/fontkit');
                } else {
                    // If require doesn't work, try to get it from window or global
                    fontkit = window.fontkit || global.fontkit;
                }
                
                if (fontkit) {
                    pdfLibDoc.registerFontkit(fontkit);
                    console.log('✓ Fontkit registered successfully - custom fonts can now be embedded');
                } else {
                    console.warn('Fontkit not available - using standard font matching');
                }
            } catch (fontkitError) {
                console.warn('Could not load fontkit (fonts will be matched to standard fonts):', fontkitError.message);
                // Continue without fontkit - we'll use improved standard font matching
            }
            
            console.log('✓ PDF loaded successfully with pdf-lib');
        } catch (pdfLibError) {
            console.error('✗ Error loading PDF with pdf-lib:', pdfLibError);
            console.error('Error details:', pdfLibError.stack);
            const errorMsg = pdfLibError.message || 'Unknown error';
            alert('⚠️ Warning: Could not load PDF for editing.\n\nError: ' + errorMsg + '\n\nYou can still view and highlight text, but saving edits requires PDF-lib.\n\nPlease:\n1. Check your internet connection\n2. Refresh the page (Cmd/Ctrl+R)\n3. Try opening the PDF again');
            // Continue without pdf-lib - user can still view but editing might be limited
            pdfLibDoc = null;
        }

        // Show PDF viewer, hide empty state
        emptyState.classList.add('hidden');
        pdfViewer.style.display = 'flex';
        
        // Show edit mode indicator if text tool is active
        if (editModeIndicator && currentTool === 'text') {
            editModeIndicator.style.display = 'block';
        }
        
        // Show zoom controls if read tool is active
        if (zoomControls && currentTool === 'read') {
            zoomControls.style.display = 'flex';
        }
        
        // Enable buttons
        saveBtn.disabled = false;
        saveAsBtn.disabled = false;
        prevPageBtn.disabled = false;
        nextPageBtn.disabled = false;

        // Render first page
        await renderPage(1);
        updatePageInfo();
    } catch (error) {
        alert('Error loading PDF: ' + error.message);
        console.error('Full error:', error);
        // Reset state on error
        emptyState.classList.remove('hidden');
        pdfViewer.style.display = 'none';
        saveBtn.disabled = true;
        saveAsBtn.disabled = true;
        
        // Hide edit mode indicator when no PDF is loaded
        if (editModeIndicator) {
            editModeIndicator.style.display = 'none';
        }
    }
}

async function renderPage(pageNum) {
    try {
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: zoomLevel });
        
        // Store current viewport for zoom calculations
        currentViewport = viewport;
        
        // Create canvas for PDF page
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        canvas.className = 'pdf-page';

        // Remove old page canvases and text overlay
        pdfViewer.innerHTML = '';
        // Clear text items but preserve images
        const imageWrappers = Array.from(textOverlay.querySelectorAll('.image-wrapper'));
        textOverlay.innerHTML = '';
        // Re-add image wrappers after clearing
        imageWrappers.forEach(wrapper => {
            textOverlay.appendChild(wrapper);
        });
        pdfViewer.appendChild(canvas);

        // Render PDF page
        const renderContext = {
            canvasContext: context,
            viewport: viewport
        };
        await page.render(renderContext).promise;

        // Extract and display text items (don't fail if this errors)
        try {
            await extractAndDisplayText(page, pageNum, viewport);
            // Edits are applied inside extractAndDisplayText before creating DOM elements
            // But we still need to apply visual feedback and restore new text items
            applyEditsToPage(pageNum);
        } catch (textError) {
            console.warn('Text extraction failed, continuing without text editing:', textError);
        }
        
        // Restore images for this page
        if (imageEdits[pageNum] && imageEdits[pageNum].length > 0) {
            // Remove existing images for this page first
            const existingWrappers = textOverlay.querySelectorAll(`.image-wrapper[data-page-num="${pageNum}"]`);
            existingWrappers.forEach(wrapper => wrapper.remove());
            
            // Restore all images for this page
            imageEdits[pageNum].forEach((imageEdit, index) => {
                // Temporarily set the index for displayImageOnOverlay
                imageEdit._tempIndex = index;
                displayImageOnOverlay(imageEdit, pageNum);
                delete imageEdit._tempIndex;
            });
        }

        // Update annotation canvas and text overlay
        // Use requestAnimationFrame to ensure DOM is ready
        requestAnimationFrame(() => {
            updateAnnotationCanvas(viewport.width, viewport.height);
            // Hide original text after canvas is positioned
            hideOriginalTextForEdits(pageNum, viewport);
        });
        setTimeout(() => {
            updateAnnotationCanvas(viewport.width, viewport.height);
            // Hide original text after canvas is positioned
            hideOriginalTextForEdits(pageNum, viewport);
        }, 100);
        setTimeout(() => {
            updateAnnotationCanvas(viewport.width, viewport.height);
            // Hide original text after canvas is positioned
            hideOriginalTextForEdits(pageNum, viewport);
        }, 300);
        
        // Re-render annotations (but don't clear white rectangles for edited text)
        redrawAnnotations();
        // Also hide original text immediately (will be redrawn after positioning)
        hideOriginalTextForEdits(pageNum, viewport);
        
        // Update current page number
        currentPage = pageNum;
        
        // Update page info to reflect current page
        updatePageInfo();
    } catch (error) {
        console.error('Error rendering page:', error);
        alert('Error rendering page ' + pageNum + ': ' + error.message);
    }
}

function updateAnnotationCanvas(width, height) {
    const pdfPage = document.querySelector('.pdf-page');
    if (!pdfPage) {
        console.warn('PDF page not found for positioning');
        return;
    }

    // Get the PDF page's position relative to the container
    const pdfContainerRect = pdfContainer.getBoundingClientRect();
    const pdfPageRect = pdfPage.getBoundingClientRect();
    
    // Calculate position relative to pdfContainer (parent of both pdfViewer and textOverlay)
    const relativeTop = pdfPageRect.top - pdfContainerRect.top + pdfContainer.scrollTop;
    const relativeLeft = pdfPageRect.left - pdfContainerRect.left + pdfContainer.scrollLeft;

    console.log('Positioning overlay:', {
        pdfPageRect: { top: pdfPageRect.top, left: pdfPageRect.left, width: pdfPageRect.width, height: pdfPageRect.height },
        pdfContainerRect: { top: pdfContainerRect.top, left: pdfContainerRect.left },
        relativeTop,
        relativeLeft,
        canvasWidth: width,
        canvasHeight: height
    });

    annotationCanvas.width = width;
    annotationCanvas.height = height;
    annotationCanvas.style.width = width + 'px';
    annotationCanvas.style.height = height + 'px';
    annotationCanvas.style.position = 'absolute';
    annotationCanvas.style.top = relativeTop + 'px';
    annotationCanvas.style.left = relativeLeft + 'px';
    annotationCanvas.style.zIndex = '5'; // Above PDF but below text overlay
    annotationCanvas.style.pointerEvents = (currentTool === 'draw' || currentTool === 'erase' || currentTool === 'highlight') ? 'auto' : 'none';
    
    // Update text overlay position to match PDF page exactly
    // Position relative to pdfContainer (its parent)
    textOverlay.style.width = width + 'px';
    textOverlay.style.height = height + 'px';
    textOverlay.style.position = 'absolute';
    textOverlay.style.top = relativeTop + 'px';
    textOverlay.style.left = relativeLeft + 'px';
    textOverlay.style.margin = '0';
    textOverlay.style.padding = '0';
    textOverlay.style.zIndex = '10';
    
    console.log('Text overlay positioned at:', {
        top: textOverlay.style.top,
        left: textOverlay.style.left,
        width: textOverlay.style.width,
        height: textOverlay.style.height,
        computedTop: window.getComputedStyle(textOverlay).top,
        computedLeft: window.getComputedStyle(textOverlay).left
    });
    
    // Zoom is disabled - text positions remain fixed
}

function updatePageInfo() {
    pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
    prevPageBtn.disabled = currentPage === 1;
    nextPageBtn.disabled = currentPage === totalPages;
}

function setTool(tool) {
    currentTool = tool;
    
    // Update button states
    [readToolBtn, textToolBtn, highlightToolBtn, drawToolBtn, eraseToolBtn, imageToolBtn].forEach(btn => {
        btn.classList.remove('active');
    });
    
    if (tool === 'read') readToolBtn.classList.add('active');
    if (tool === 'text') textToolBtn.classList.add('active');
    if (tool === 'highlight') highlightToolBtn.classList.add('active');
    if (tool === 'draw') drawToolBtn.classList.add('active');
    if (tool === 'erase') eraseToolBtn.classList.add('active');
    
    // Hide cursor preview when not using draw/erase
    if (cursorPreview && tool !== 'draw' && tool !== 'erase') {
        cursorPreview.classList.remove('erase-cursor', 'draw-cursor');
    }
    
    // Show/hide edit mode indicator
    if (editModeIndicator) {
        if (tool === 'text' && pdfDoc) {
            editModeIndicator.style.display = 'block';
        } else {
            editModeIndicator.style.display = 'none';
        }
    }
    
    // Show/hide zoom controls - only in Read mode
    if (zoomControls) {
        if (tool === 'read' && pdfDoc) {
            zoomControls.style.display = 'flex';
        } else {
            zoomControls.style.display = 'none';
            // Reset zoom to 100% when leaving Read mode to prevent issues
            if (tool !== 'read' && zoomLevel !== 1.0) {
                zoomLevel = 1.0;
                updateZoomDisplay();
                if (pdfDoc && currentPage) {
                    renderPage(currentPage);
                }
            }
        }
    }
    
    // Show/hide resize handles based on tool
    const imageWrappers = document.querySelectorAll('.image-wrapper');
    imageWrappers.forEach(wrapper => {
        const handles = wrapper.querySelectorAll('.resize-handle');
        if (tool === 'image') {
            handles.forEach(handle => handle.style.display = 'block');
            wrapper.style.cursor = 'move';
        } else {
            handles.forEach(handle => handle.style.display = 'none');
            wrapper.style.cursor = 'default';
        }
    });

    // Update canvas pointer events
    if (pdfDoc) {
        const pdfPage = document.querySelector('.pdf-page');
        if (pdfPage) {
            annotationCanvas.style.pointerEvents = (tool === 'draw' || tool === 'erase' || tool === 'highlight') ? 'auto' : 'none';
            // Enable text overlay interaction when text tool is selected
            textOverlay.style.pointerEvents = (tool === 'text') ? 'auto' : 'none';
            
            // Add/remove class to show text items when text tool is active
            if (tool === 'text') {
                textOverlay.classList.add('text-tool-active');
            } else {
                textOverlay.classList.remove('text-tool-active');
            }
        }
    }
}

// Drawing functionality - Enhanced for signatures
annotationCanvas.addEventListener('mousedown', (e) => {
    if (currentTool === 'draw' || currentTool === 'erase' || currentTool === 'highlight') {
        isDrawing = true;
        const rect = annotationCanvas.getBoundingClientRect();
        lastX = e.clientX - rect.left;
        lastY = e.clientY - rect.top;
        
        // Start a new drawing path
        if (currentTool === 'draw') {
            points = [{x: lastX, y: lastY, time: Date.now(), width: parseFloat(strokeWidth.value)}];
            currentDrawingPath = [{x: lastX, y: lastY}];
            lastPoint = {x: lastX, y: lastY};
            lastTime = Date.now();
            
            // Draw initial point
            ctx.beginPath();
            ctx.arc(lastX, lastY, parseFloat(strokeWidth.value) / 2, 0, Math.PI * 2);
            ctx.fillStyle = colorPicker.value;
            ctx.fill();
        } else if (currentTool === 'erase') {
            // Save canvas state before erasing for undo
            window.eraseCanvasStateBefore = annotationCanvas.toDataURL();
            
            // Erase at initial click point
            ctx.globalCompositeOperation = 'destination-out';
            ctx.beginPath();
            ctx.arc(lastX, lastY, parseInt(strokeWidth.value) * 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalCompositeOperation = 'source-over';
        } else if (currentTool === 'highlight') {
            // Store start position for highlight rectangle
            highlightStartX = lastX;
            highlightStartY = lastY;
        }
    }
});

annotationCanvas.addEventListener('mousemove', (e) => {
    if (!isDrawing) return;
    
    const rect = annotationCanvas.getBoundingClientRect();
    const currentX = e.clientX - rect.left;
    const currentY = e.clientY - rect.top;
    const currentTime = Date.now();

    if (currentTool === 'draw') {
        // Calculate distance and speed for variable line width
        const distance = Math.sqrt(Math.pow(currentX - lastX, 2) + Math.pow(currentY - lastY, 2));
        const timeDelta = currentTime - lastTime;
        const speed = timeDelta > 0 ? distance / timeDelta : 0;
        
        // Variable line width based on speed (slower = thicker, like pen pressure)
        const baseWidth = parseFloat(strokeWidth.value);
        const minWidth = baseWidth * 0.5;
        const maxWidth = baseWidth * 1.5;
        // Slower speed = thicker line (inverse relationship)
        const speedFactor = Math.max(0, Math.min(1, 1 - (speed / 10))); // Normalize speed
        const lineWidth = minWidth + (maxWidth - minWidth) * speedFactor;
        
        // Add point with width information
        const point = {x: currentX, y: currentY, time: currentTime, width: lineWidth};
        points.push(point);
        currentDrawingPath.push({x: currentX, y: currentY});
        
        // Draw smooth curve using quadratic bezier
        if (points.length >= 2) {
            ctx.beginPath();
            ctx.strokeStyle = colorPicker.value;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            
            if (points.length === 2) {
                // First segment - simple line
                ctx.moveTo(points[0].x, points[0].y);
                ctx.lineTo(points[1].x, points[1].y);
                ctx.lineWidth = (points[0].width + points[1].width) / 2;
            } else {
                // Use quadratic curves for smooth lines
                const p0 = points[points.length - 3];
                const p1 = points[points.length - 2];
                const p2 = points[points.length - 1];
                
                // Control point is the midpoint between p0 and p1
                const cp1x = (p0.x + p1.x) / 2;
                const cp1y = (p0.y + p1.y) / 2;
                const cp2x = (p1.x + p2.x) / 2;
                const cp2y = (p1.y + p2.y) / 2;
                
                ctx.moveTo(cp1x, cp1y);
                ctx.quadraticCurveTo(p1.x, p1.y, cp2x, cp2y);
                ctx.lineWidth = (p1.width + p2.width) / 2;
            }
            
            ctx.stroke();
        }
        
        lastPoint = {x: currentX, y: currentY};
        lastTime = currentTime;
    } else if (currentTool === 'erase') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        ctx.arc(currentX, currentY, parseInt(strokeWidth.value) * 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
    } else if (currentTool === 'highlight') {
        // Redraw canvas and show highlight preview
        redrawAnnotations();
        
        // Draw highlight preview rectangle
        const width = currentX - highlightStartX;
        const height = currentY - highlightStartY;
        
        ctx.fillStyle = colorPicker.value + '40'; // Add transparency (25%)
        ctx.strokeStyle = colorPicker.value + '80'; // Semi-transparent border
        ctx.lineWidth = 1;
        ctx.fillRect(highlightStartX, highlightStartY, width, height);
        ctx.strokeRect(highlightStartX, highlightStartY, width, height);
    }

    lastX = currentX;
    lastY = currentY;
});

annotationCanvas.addEventListener('mouseup', (e) => {
    if (isDrawing && currentTool === 'draw' && currentDrawingPath.length > 1) {
        // Save the completed drawing path
        if (!annotations[currentPage]) {
            annotations[currentPage] = [];
        }
        const drawAnnotation = {
            type: 'draw',
            path: [...currentDrawingPath],
            color: colorPicker.value,
            width: parseInt(strokeWidth.value)
        };
        annotations[currentPage].push(drawAnnotation);
        currentDrawingPath = [];
        console.log('Drawing saved for page', currentPage);
        
        // Push to undo stack
        pushToUndoStack({
            type: 'draw',
            page: currentPage,
            data: drawAnnotation
        });
    } else if (isDrawing && currentTool === 'highlight') {
        // Save the highlight rectangle
        const rect = annotationCanvas.getBoundingClientRect();
        const endX = e.clientX - rect.left;
        const endY = e.clientY - rect.top;
        
        const x = Math.min(highlightStartX, endX);
        const y = Math.min(highlightStartY, endY);
        const width = Math.abs(endX - highlightStartX);
        const height = Math.abs(endY - highlightStartY);
        
        // Only save if the highlight has some size
        if (width > 5 && height > 5) {
            if (!annotations[currentPage]) {
                annotations[currentPage] = [];
            }
            const highlightAnnotation = {
                type: 'highlight',
                x: x,
                y: y,
                width: width,
                height: height,
                color: colorPicker.value
            };
            annotations[currentPage].push(highlightAnnotation);
            console.log('Highlight saved for page', currentPage);
            
            // Push to undo stack
            pushToUndoStack({
                type: 'highlight',
                page: currentPage,
                data: highlightAnnotation
            });
            
            // Redraw to show the saved highlight
            redrawAnnotations();
        }
    } else if (isDrawing && currentTool === 'erase') {
        // Save erase action to undo stack
        if (window.eraseCanvasStateBefore) {
            pushToUndoStack({
                type: 'erase',
                page: currentPage,
                canvasState: window.eraseCanvasStateBefore,
                canvasStateAfter: annotationCanvas.toDataURL()
            });
            window.eraseCanvasStateBefore = null;
        }
    }
    isDrawing = false;
});

annotationCanvas.addEventListener('mouseleave', () => {
    if (isDrawing && currentTool === 'draw' && currentDrawingPath.length > 1) {
        // Save the drawing path when mouse leaves
        if (!annotations[currentPage]) {
            annotations[currentPage] = [];
        }
        annotations[currentPage].push({
            type: 'draw',
            path: [...currentDrawingPath],
            points: [...points], // Save points with width info
            color: colorPicker.value,
            width: parseFloat(strokeWidth.value)
        });
        currentDrawingPath = [];
        points = [];
        lastPoint = null;
        console.log('Drawing saved for page', currentPage);
    }
    isDrawing = false;
    
    // Hide cursor preview when leaving canvas
    if (cursorPreview) {
        cursorPreview.classList.remove('erase-cursor', 'draw-cursor');
    }
});

// Show cursor preview for draw/erase tools
function updateCursorPreview(e) {
    if (!cursorPreview || !pdfContainer) return;
    
    if (currentTool === 'erase' || currentTool === 'draw') {
        const containerRect = pdfContainer.getBoundingClientRect();
        const x = e.clientX - containerRect.left + pdfContainer.scrollLeft;
        const y = e.clientY - containerRect.top + pdfContainer.scrollTop;
        
        // Calculate size based on tool
        let size;
        if (currentTool === 'erase') {
            size = parseInt(strokeWidth.value) * 4; // Eraser is 2x stroke width radius, so 4x diameter
        } else {
            size = parseInt(strokeWidth.value);
        }
        
        cursorPreview.style.left = x + 'px';
        cursorPreview.style.top = y + 'px';
        cursorPreview.style.width = size + 'px';
        cursorPreview.style.height = size + 'px';
        
        if (currentTool === 'erase') {
            cursorPreview.classList.add('erase-cursor');
            cursorPreview.classList.remove('draw-cursor');
        } else if (currentTool === 'draw') {
            cursorPreview.classList.add('draw-cursor');
            cursorPreview.classList.remove('erase-cursor');
            cursorPreview.style.borderColor = colorPicker.value;
            cursorPreview.style.backgroundColor = colorPicker.value;
        }
    } else {
        cursorPreview.classList.remove('erase-cursor', 'draw-cursor');
    }
}

// Add mousemove listener to pdfContainer for cursor preview
if (pdfContainer) {
    pdfContainer.addEventListener('mousemove', updateCursorPreview);
    pdfContainer.addEventListener('mouseleave', () => {
        if (cursorPreview) {
            cursorPreview.classList.remove('erase-cursor', 'draw-cursor');
        }
    });
}

// Update cursor preview when stroke width changes
strokeWidth.addEventListener('input', (e) => {
    // Update the cursor preview size if it's visible
    if (cursorPreview && (cursorPreview.classList.contains('erase-cursor') || cursorPreview.classList.contains('draw-cursor'))) {
        let size;
        if (currentTool === 'erase') {
            size = parseInt(e.target.value) * 4;
        } else {
            size = parseInt(e.target.value);
        }
        cursorPreview.style.width = size + 'px';
        cursorPreview.style.height = size + 'px';
    }
});

// Text annotation
function addTextAnnotation(text) {
    if (!pdfDoc) return;
    
    const pdfPage = document.querySelector('.pdf-page');
    if (!pdfPage) return;
    
    // Use font size from input control, or detected properties, or defaults
    const fontSize = parseFloat(newTextFontSize.value) || newTextProperties?.fontSize || 16;
    const fontName = newTextProperties?.fontName || 'Helvetica';
    const textColor = newTextProperties?.textColor || { r: 0, g: 0, b: 0 };
    const fontFamily = newTextProperties?.fontFamily || 'normal';
    
    // Convert color object to CSS color string
    const colorStr = `rgb(${Math.round((textColor.r || 0) * 255)}, ${Math.round((textColor.g || 0) * 255)}, ${Math.round((textColor.b || 0) * 255)})`;
    
    // Handle multi-line text - split by line breaks
    const lines = text.split('\n');
    const lineHeight = fontSize * 1.2; // Line height with spacing
    const maxLineWidth = Math.max(...lines.map(line => line.length * fontSize * 0.6), 100);
    const totalHeight = lines.length * lineHeight;
    
    // Create text item object for saving
    const textItem = {
        text: text,
        lines: lines, // Store lines separately for rendering
        x: newTextClickPosition?.x || (pdfPage.width / 2),
        y: newTextClickPosition?.y || (pdfPage.height / 2),
        width: maxLineWidth, // Use max line width
        height: totalHeight, // Total height for all lines
        fontSize: fontSize,
        lineHeight: lineHeight,
        fontName: fontName,
        fontFamily: fontFamily,
        textColor: textColor,
        rotation: 0,
        originalIndex: -1, // New text doesn't have an original index
        originalPdfY: 0,
        originalViewport: currentViewport ? { width: currentViewport.width, height: currentViewport.height } : { width: pdfPage.width, height: pdfPage.height }
    };
    
    // Store as a new text item for this page
    if (!textItems[currentPage]) {
        textItems[currentPage] = [];
    }
    textItems[currentPage].push(textItem);
    
    // Create visual element
    createTextItemElement(textItem, currentPage);
    
    // Also store as an edit (new text addition)
    if (!textEdits[currentPage]) {
        textEdits[currentPage] = [];
    }
    
    // For new text, we'll mark it as an addition (originalText is empty)
    const newEdit = {
        originalText: '', // Empty for new text
        newText: text,
        x: textItem.x,
        y: textItem.y,
        width: textItem.width,
        height: textItem.height,
        fontSize: fontSize,
        fontName: fontName,
        fontFamily: fontFamily,
        textColor: textColor,
        rotation: 0,
        originalIndex: -1
    };
    textEdits[currentPage].push(newEdit);
    
    // Push to undo stack
    pushToUndoStack({
        type: 'textEdit',
        page: currentPage,
        data: newEdit
    });
    
    console.log('Added new text with properties:', {
        fontName,
        fontSize,
        color: colorStr,
        position: { x: textItem.x, y: textItem.y }
    });
    
    // Clear stored properties
    newTextProperties = null;
    newTextClickPosition = null;
}

function makeDraggable(element) {
    let isDragging = false;
    let currentX;
    let currentY;
    let initialX;
    let initialY;

    element.addEventListener('mousedown', (e) => {
        isDragging = true;
        initialX = e.clientX - element.offsetLeft;
        initialY = e.clientY - element.offsetTop;
    });

    document.addEventListener('mousemove', (e) => {
        if (isDragging) {
            e.preventDefault();
            currentX = e.clientX - initialX;
            currentY = e.clientY - initialY;
            element.style.left = currentX + 'px';
            element.style.top = currentY + 'px';
        }
    });

    document.addEventListener('mouseup', () => {
        isDragging = false;
    });
}

function redrawAnnotations() {
    // Clear and redraw annotations for current page
    // Note: We'll redraw white rectangles for edited text after clearing
    ctx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
    
    // Redraw saved drawings for current page
    if (annotations[currentPage] && annotations[currentPage].length > 0) {
        annotations[currentPage].forEach(drawing => {
            if (drawing.type === 'draw' && drawing.path && drawing.path.length > 1) {
                ctx.strokeStyle = drawing.color;
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';
                
                // Use smooth curves if points data is available (signature mode)
                if (drawing.points && drawing.points.length > 1) {
                    ctx.beginPath();
                    
                    // Draw initial point
                    if (drawing.points[0].width) {
                        ctx.beginPath();
                        ctx.arc(drawing.points[0].x, drawing.points[0].y, drawing.points[0].width / 2, 0, Math.PI * 2);
                        ctx.fillStyle = drawing.color;
                        ctx.fill();
                    }
                    
                    // Draw smooth curves with variable width
                    for (let i = 1; i < drawing.points.length; i++) {
                        const p0 = drawing.points[i - 1];
                        const p1 = drawing.points[i];
                        
                        if (i === 1) {
                            // First segment
                            ctx.beginPath();
                            ctx.moveTo(p0.x, p0.y);
                            ctx.lineTo(p1.x, p1.y);
                            ctx.lineWidth = (p0.width + p1.width) / 2;
                            ctx.stroke();
                        } else {
                            // Use quadratic curves for smooth lines
                            const pPrev = drawing.points[i - 2];
                            const cp1x = (pPrev.x + p0.x) / 2;
                            const cp1y = (pPrev.y + p0.y) / 2;
                            const cp2x = (p0.x + p1.x) / 2;
                            const cp2y = (p0.y + p1.y) / 2;
                            
                            ctx.beginPath();
                            ctx.moveTo(cp1x, cp1y);
                            ctx.quadraticCurveTo(p0.x, p0.y, cp2x, cp2y);
                            ctx.lineWidth = (p0.width + p1.width) / 2;
                            ctx.stroke();
                        }
                    }
                } else {
                    // Fallback to simple lines for old drawings
                    ctx.beginPath();
                    ctx.moveTo(drawing.path[0].x, drawing.path[0].y);
                    for (let i = 1; i < drawing.path.length; i++) {
                        ctx.lineTo(drawing.path[i].x, drawing.path[i].y);
                    }
                    ctx.lineWidth = drawing.width;
                    ctx.stroke();
                }
            } else if (drawing.type === 'highlight') {
                // Draw highlight rectangle
                ctx.fillStyle = drawing.color + '40'; // 25% opacity
                ctx.strokeStyle = drawing.color + '80'; // 50% opacity border
                ctx.lineWidth = 1;
                ctx.fillRect(drawing.x, drawing.y, drawing.width, drawing.height);
                ctx.strokeRect(drawing.x, drawing.y, drawing.width, drawing.height);
            }
        });
    }
}

// Hide original PDF text for edited items by drawing white rectangles
function hideOriginalTextForEdits(pageNum, viewport) {
    if (!textEdits[pageNum] || textEdits[pageNum].length === 0) {
        return; // No edits for this page
    }
    
    // Ensure canvas is ready
    if (!annotationCanvas || annotationCanvas.width === 0 || annotationCanvas.height === 0) {
        console.warn('Annotation canvas not ready for hiding original text');
        return;
    }
    
    const annotationCtx = annotationCanvas.getContext('2d');
    
    textEdits[pageNum].forEach(edit => {
        // Only hide original text if this is an edit (not new text)
        if (edit.originalIndex !== -1 && edit.originalText) {
            // Draw white rectangle to cover original text
            // Coordinates are in viewport space (same as text overlay)
            annotationCtx.save();
            annotationCtx.fillStyle = 'white';
            annotationCtx.globalCompositeOperation = 'source-over';
            
            // Use original position to cover the original text (even if edited text was moved)
            const originalX = edit.originalX !== undefined ? edit.originalX : edit.x;
            const originalY = edit.originalY !== undefined ? edit.originalY : edit.y;
            const originalWidth = edit.originalWidth !== undefined ? edit.originalWidth : (edit.originalText.length * edit.fontSize * 0.6);
            const originalHeight = edit.originalHeight !== undefined ? edit.originalHeight : edit.fontSize;
            
            // Calculate width to cover both original and new text (whichever is larger)
            const newWidth = edit.width || (edit.newText.length * edit.fontSize * 0.6);
            const coverWidth = Math.max(originalWidth, newWidth);
            
            // Add padding to ensure full coverage
            const padding = 5;
            const rectX = originalX - padding;
            const rectY = originalY - padding;
            const rectWidth = coverWidth + (padding * 2);
            const rectHeight = Math.max(originalHeight, edit.height || edit.fontSize * 1.2) + (padding * 2);
            
            // Draw white rectangle to cover original text
            annotationCtx.fillRect(rectX, rectY, rectWidth, rectHeight);
            
            console.log(`Hiding original text at: x=${rectX}, y=${rectY}, width=${rectWidth}, height=${rectHeight}, originalX=${originalX}, originalY=${originalY}`);
            annotationCtx.restore();
        }
    });
}

async function savePdf(filePath) {
    try {
        console.log('savePdf called with filePath:', filePath);
        console.log('currentFilePath:', currentFilePath);
        console.log('pdfLibDoc:', pdfLibDoc);
        console.log('textEdits:', textEdits);
        
        if (!currentFilePath && !filePath) {
            alert('No PDF loaded');
            return;
        }
        
        // Use provided filePath or currentFilePath
        const targetPath = filePath || currentFilePath;
        if (!targetPath) {
            alert('No file path specified for saving');
            return;
        }
        
        // Check if PDFLib is available
        if (typeof PDFLib === 'undefined') {
            alert('PDF-lib library is not loaded. Please refresh the page and try again.');
            return;
        }
        
        // If pdfLibDoc is null, try to reload it
        if (!pdfLibDoc) {
            console.log('pdfLibDoc is null, attempting to reload...');
            
            // First check if PDFLib is available
            if (typeof PDFLib === 'undefined') {
                alert('PDF-lib library is not loaded.\n\nPlease:\n1. Check your internet connection\n2. Refresh the page (Cmd/Ctrl+R)\n3. Try opening the PDF again');
                return;
            }
            
            try {
                const result = await ipcRenderer.invoke('read-file', currentFilePath);
                if (result.success) {
                    const { PDFDocument } = PDFLib;
                    
                    // Create a fresh copy to avoid detached ArrayBuffer issues
                    const arrayBuffer = result.data;
                    const pdfLibArrayBuffer = new ArrayBuffer(arrayBuffer.byteLength);
                    const sourceView = new Uint8Array(arrayBuffer);
                    const targetView = new Uint8Array(pdfLibArrayBuffer);
                    targetView.set(sourceView);
                    
                    console.log('Reloading PDF with pdf-lib, arrayBuffer size:', pdfLibArrayBuffer.byteLength);
                    pdfLibDoc = await PDFDocument.load(pdfLibArrayBuffer);
                    console.log('✓ Successfully reloaded PDF with pdf-lib');
                } else {
                    alert('Could not reload PDF for editing: ' + result.error);
                    return;
                }
            } catch (reloadError) {
                console.error('✗ Error reloading PDF:', reloadError);
                alert('PDF editing not available.\n\nError: ' + (reloadError.message || 'Unknown error') + '\n\nPlease try:\n1. Closing and reopening the PDF\n2. Refreshing the page\n3. Checking your internet connection');
                return;
            }
        }

        console.log('Saving PDF with edits:', textEdits);
        
        // Check if there are any edits
        const hasEdits = Object.keys(textEdits).length > 0;
        if (!hasEdits) {
            console.log('No text edits to apply');
            // Still save the PDF even if no edits
        }

        // Apply text edits to PDF
        const pages = pdfLibDoc.getPages();
        
        for (const pageNum in textEdits) {
            const pageIndex = parseInt(pageNum) - 1; // Convert to 0-based index
            console.log(`Processing edits for page ${pageNum} (index ${pageIndex})`);
            
            if (pageIndex >= 0 && pageIndex < pages.length) {
                const page = pages[pageIndex];
                const edits = textEdits[pageNum];
                
                console.log(`Found ${edits.length} edits for page ${pageNum}`);
                
                // Get page dimensions
                const { width, height } = page.getSize();
                console.log(`Page ${pageNum} dimensions: ${width} x ${height}`);
                
                // For each text edit, we need to remove the old text and add new text
                // Note: pdf-lib doesn't directly support text replacement, so we'll overlay new text
                // This is a simplified approach - for production, you'd need more sophisticated text replacement
                
                for (const edit of edits) {
                    console.log('Applying edit:', edit);
                    try {
                        // Get the original page viewport to calculate proper coordinates
                        const pdfPage = await pdfDoc.getPage(parseInt(pageNum));
                        const viewport = pdfPage.getViewport({ scale: 1.0 });
                        
                        console.log(`Viewport for page ${pageNum}: ${viewport.width} x ${viewport.height}`);
                        console.log(`Edit coordinates: x=${edit.x}, y=${edit.y}, fontSize=${edit.fontSize}`);
                        
                        // Use original position for erasing, current position for drawing new text
                        const eraseX = edit.originalX !== undefined ? edit.originalX : edit.x;
                        const eraseY = edit.originalY !== undefined ? edit.originalY : edit.y;
                        const eraseWidth = edit.originalWidth !== undefined ? edit.originalWidth : (edit.originalText.length * edit.fontSize * 0.6);
                        const eraseHeight = edit.originalHeight !== undefined ? edit.originalHeight : edit.fontSize;
                        
                        // Convert viewport coordinates back to PDF coordinates for erasing
                        // edit.y is the TOP of the text in viewport (top-left origin)
                        // PDF coordinates have origin at bottom-left
                        // To convert: PDF Y = viewport.height - viewportY
                        // But we need the baseline, not the top
                        // The baseline is approximately at: top + (fontSize * 0.82)
                        const eraseBaselineY = eraseY + (edit.fontSize * 0.82);
                        const pdfEraseY = viewport.height - eraseBaselineY;
                        
                        // Convert viewport coordinates for drawing new text (might be at different position if moved)
                        // edit.y is the top, baseline is at top + (fontSize * 0.82)
                        const textBaselineY = edit.y + (edit.fontSize * 0.82);
                        const pdfY = viewport.height - textBaselineY;
                        
                        console.log(`Erase at PDF: x=${eraseX}, y=${pdfEraseY}, Draw at PDF: x=${edit.x}, y=${pdfY}`);
                        
                        // Only erase old text if this is an edit (not a new text addition)
                        const isNewText = !edit.originalText || edit.originalText.trim() === '';
                        
                        if (!isNewText) {
                            // Calculate width for erasing old text - use original width
                            const charWidth = edit.fontSize * 0.6;
                            const eraseWidthFinal = Math.max(
                                eraseWidth,
                                edit.originalText.length * charWidth,
                                edit.newText.length * charWidth,
                                edit.fontSize * 2
                            );
                            
                            const eraseRectY = pdfEraseY - (edit.fontSize * 0.3);
                            const eraseRectHeight = edit.fontSize * 1.5;
                            console.log(`Drawing erase rectangle: x=${eraseX - 2}, y=${eraseRectY}, width=${eraseWidthFinal + 4}, height=${eraseRectHeight}`);
                            console.log(`Original text: "${edit.originalText}", New text: "${edit.newText}"`);
                            
                            // Draw white rectangle to "erase" old text at ORIGINAL position
                            // pdfEraseY is the baseline, so we draw from slightly above to below
                            // pdf-lib requires colors to be created using rgb() function
                            const { rgb } = PDFLib;
                            page.drawRectangle({
                                x: eraseX - 2, // Small padding
                                y: eraseRectY, // Cover from above baseline
                                width: eraseWidthFinal + 4, // Extra padding
                                height: eraseRectHeight, // Cover full text height
                                color: rgb(1, 1, 1), // White using rgb() function
                                opacity: 1
                            });
                            console.log(`✓ Erase rectangle drawn`);
                        }
                        
                        // Parse text color and convert to pdf-lib format
                        // pdf-lib requires colors to be created using rgb() function
                        const { rgb } = PDFLib;
                        let pdfLibColor = rgb(0, 0, 0); // Default black
                        
                        if (edit.textColor) {
                            if (typeof edit.textColor === 'object' && edit.textColor.r !== undefined) {
                                // Already in {r, g, b} format with values 0-1
                                pdfLibColor = rgb(edit.textColor.r, edit.textColor.g, edit.textColor.b);
                            } else if (typeof edit.textColor === 'string') {
                                // Parse RGB string like "rgb(0,0,0)" or "rgb(255,255,255)"
                                const match = edit.textColor.match(/rgb\((\d+),(\d+),(\d+)\)/);
                                if (match) {
                                    // Convert from 0-255 range to 0-1 range
                                    pdfLibColor = rgb(
                                        parseInt(match[1]) / 255,
                                        parseInt(match[2]) / 255,
                                        parseInt(match[3]) / 255
                                    );
                                }
                            }
                        }
                        
                        // Prepare text options with font properties
                        // pdfY is already the baseline position in PDF coordinates
                        const textOptions = {
                            x: edit.x,
                            y: pdfY, // Baseline position (already calculated)
                            size: edit.fontSize,
                            color: pdfLibColor, // Use pdf-lib color object
                        };
                        
                        console.log(`Drawing text "${edit.newText}" at: x=${textOptions.x}, y=${textOptions.y}, size=${textOptions.size}`);
                        
                        // Try to get the font from the original PDF page first
                        // This preserves the exact font used in the PDF
                        let fontSet = false;
                        
                        try {
                            // Try to access fonts from the original PDF page
                            // pdf-lib loads fonts when loading the PDF, we can try to reference them
                            const originalPage = pages[pageIndex];
                            
                            // Attempt to get font from page's font dictionary
                            // This is a workaround - pdf-lib doesn't directly expose this, but we can try
                            // to match by font name from the loaded document
                            
                            // For now, we'll use improved matching, but in the future we could
                            // extract actual font bytes from the PDF if needed
                        } catch (fontExtractError) {
                            console.log('Could not extract font from page, using matching:', fontExtractError);
                        }
                        
                        // Match and embed the font, using cache to avoid re-embedding
                        // CRITICAL: If user selected a font, use that FIRST (highest priority)
                        console.log('Checking for selected font. edit.selectedFont:', edit.selectedFont, 'edit:', edit);
                        
                        if (!fontSet && edit.selectedFont) {
                            try {
                                // User selected a font from the dropdown - use it directly
                                const cacheKey = `selected_${edit.selectedFont}`;
                                
                                console.log('✓ User selected font found:', edit.selectedFont);
                                
                                if (fontCache[cacheKey]) {
                                    textOptions.font = fontCache[cacheKey];
                                    console.log('Using cached selected font:', edit.selectedFont);
                                    fontSet = true;
                                } else {
                                    console.log('Embedding user-selected font:', edit.selectedFont);
                                    const embeddedFont = await pdfLibDoc.embedFont(edit.selectedFont);
                                    fontCache[cacheKey] = embeddedFont;
                                    textOptions.font = embeddedFont;
                                    fontSet = true;
                                    console.log('✓ Successfully embedded selected font:', edit.selectedFont);
                                }
                            } catch (fontError) {
                                console.error('✗ Could not embed selected font:', fontError);
                                console.warn('Falling back to font matching');
                            }
                        } else if (!edit.selectedFont) {
                            console.log('No selectedFont in edit, will use font matching');
                        }
                        
                        if (!fontSet && edit.fontName) {
                            try {
                                const fontName = edit.fontName;
                                const cacheKey = `${fontName}_${edit.fontFamily || 'normal'}`;
                                
                                // Check font cache first
                                if (fontCache[cacheKey]) {
                                    textOptions.font = fontCache[cacheKey];
                                    console.log('Using cached font for:', fontName);
                                    fontSet = true;
                                } else {
                                    console.log('Matching font for:', fontName, 'family:', edit.fontFamily);
                                    
                                    // Parse font name more carefully to preserve exact style
                                    let baseFontName = fontName;
                                    
                                    // Remove prefixes (like "ABCDEF+")
                                    if (fontName.includes('+')) {
                                        baseFontName = fontName.split('+').pop();
                                    }
                                    
                                    // Be more careful with suffix removal - only remove at the very end
                                    baseFontName = baseFontName.replace(/PSMT$|MT$|Std$|Pro$|Regular$/gi, '').trim();
                                    
                                    // CRITICAL: Determine bold/italic from fontFamily FIRST (most reliable)
                                    let isBold = false;
                                    let isItalic = false;
                                    
                                    console.log('Font matching - edit.fontFamily:', edit.fontFamily, 'fontName:', fontName, 'baseFontName:', baseFontName);
                                    
                                    // ALWAYS trust edit.fontFamily - it was extracted from the PDF
                                    if (edit.fontFamily === 'bold' || edit.fontFamily === 'bold-italic') {
                                        isBold = true;
                                        console.log('✓ Bold detected from fontFamily');
                                    } else if (/bold/i.test(fontName) || /bold/i.test(baseFontName)) {
                                        isBold = true;
                                        console.log('✓ Bold detected from font name');
                                    }
                                    
                                    if (edit.fontFamily === 'italic' || edit.fontFamily === 'bold-italic') {
                                        isItalic = true;
                                        console.log('✓ Italic detected from fontFamily');
                                    } else if (/italic|oblique/i.test(fontName) || /italic|oblique/i.test(baseFontName)) {
                                        isItalic = true;
                                        console.log('✓ Italic detected from font name');
                                    }
                                    
                                    console.log('Final determination - isBold:', isBold, 'isItalic:', isItalic);
                                    
                                    // Match to pdf-lib standard fonts with better accuracy
                                    let pdfLibFontName = null;
                                    const lowerBase = baseFontName.toLowerCase();
                                    const lowerOriginal = fontName.toLowerCase();
                                    
                                    // Match font families more accurately
                                    if (/helvetica|arial|sans/i.test(lowerBase) || /helvetica|arial|sans/i.test(lowerOriginal)) {
                                        pdfLibFontName = isBold && isItalic ? 'Helvetica-BoldOblique' :
                                                       isBold ? 'Helvetica-Bold' :
                                                       isItalic ? 'Helvetica-Oblique' : 'Helvetica';
                                    } else if (/times|serif/i.test(lowerBase) || /times|serif/i.test(lowerOriginal)) {
                                        pdfLibFontName = isBold && isItalic ? 'Times-BoldItalic' :
                                                       isBold ? 'Times-Bold' :
                                                       isItalic ? 'Times-Italic' : 'Times-Roman';
                                    } else if (/courier|mono/i.test(lowerBase) || /courier|mono/i.test(lowerOriginal)) {
                                        pdfLibFontName = isBold && isItalic ? 'Courier-BoldOblique' :
                                                       isBold ? 'Courier-Bold' :
                                                       isItalic ? 'Courier-Oblique' : 'Courier';
                                    } else if (/symbol/i.test(lowerBase) || /symbol/i.test(lowerOriginal)) {
                                        pdfLibFontName = 'Symbol';
                                    } else if (/zapf/i.test(lowerBase) || /zapf/i.test(lowerOriginal)) {
                                        pdfLibFontName = 'ZapfDingbats';
                                    }
                                    
                                    if (pdfLibFontName) {
                                        console.log('✓ Embedding font:', pdfLibFontName, 'for original:', fontName);
                                        const embeddedFont = await pdfLibDoc.embedFont(pdfLibFontName);
                                        fontCache[cacheKey] = embeddedFont; // Cache it
                                        textOptions.font = embeddedFont;
                                        fontSet = true;
                                    } else {
                                        // Fallback: use Helvetica with correct weight
                                        const fallbackFont = isBold && isItalic ? 'Helvetica-BoldOblique' :
                                                           isBold ? 'Helvetica-Bold' :
                                                           isItalic ? 'Helvetica-Oblique' : 'Helvetica';
                                        console.warn('Font not matched, using fallback:', fallbackFont, 'Original:', fontName);
                                        const embeddedFont = await pdfLibDoc.embedFont(fallbackFont);
                                        fontCache[cacheKey] = embeddedFont;
                                        textOptions.font = embeddedFont;
                                        fontSet = true;
                                    }
                                }
                            } catch (fontError) {
                                console.warn('Font embedding error:', fontError);
                                try {
                                    if (!textOptions.font) {
                                        // Last resort: use Helvetica
                                        textOptions.font = await pdfLibDoc.embedFont('Helvetica');
                                        fontSet = true;
                                    }
                                } catch (fallbackError) {
                                    console.error('Fallback font failed:', fallbackError);
                                }
                            }
                        }
                        
                        // Apply rotation if any
                        if (edit.rotation && Math.abs(edit.rotation) > 0.1) {
                            // pdf-lib handles rotation through the transform matrix
                            // For now, we'll add text without rotation (can be enhanced later)
                        }
                        
                        // Handle multi-line text
                        const textLines = edit.newText.split('\n');
                        const lineHeight = edit.fontSize * 1.2;
                        
                        console.log(`Drawing text "${edit.newText}" with ${textLines.length} lines, options:`, textOptions);
                        
                        if (textLines.length > 1) {
                            // Draw each line separately
                            textLines.forEach((line, lineIndex) => {
                                if (line.trim() !== '') { // Skip empty lines
                                    const lineY = textOptions.y - (lineIndex * lineHeight);
                                    console.log(`Drawing line ${lineIndex}: "${line}" at y=${lineY}`);
                                    page.drawText(line, {
                                        ...textOptions,
                                        y: lineY
                                    });
                                }
                            });
                        } else {
                            // Single line text
                            console.log(`Drawing single line text: "${edit.newText}" at y=${textOptions.y}`);
                            page.drawText(edit.newText, textOptions);
                        }
                        
                        console.log(`✓ Successfully applied edit for "${edit.originalText}" -> "${edit.newText}"`);
                    } catch (editError) {
                        console.error('Error applying text edit:', editError, edit);
                        // Continue with next edit
                    }
                }
            } else {
                console.warn(`Page index ${pageIndex} is out of range. Total pages: ${pages.length}`);
            }
        }
        
        console.log('All edits applied, saving drawings...');
        
        // Save drawings to PDF
        for (const pageNum in annotations) {
            if (annotations[pageNum] && annotations[pageNum].length > 0) {
                const pageIndex = parseInt(pageNum) - 1;
                if (pageIndex >= 0 && pageIndex < pages.length) {
                    const page = pages[pageIndex];
                    
                    // Get viewport from PDF.js to convert coordinates
                    const pdfPage = await pdfDoc.getPage(parseInt(pageNum));
                    const viewport = pdfPage.getViewport({ scale: 1.0 });
                    
                    console.log(`Saving ${annotations[pageNum].length} drawings for page ${pageNum}`);
                    
                    annotations[pageNum].forEach((drawing, drawIndex) => {
                        if (drawing.type === 'draw' && drawing.path && drawing.path.length > 1) {
                            try {
                                // Convert color from hex to RGB
                                const hex = drawing.color.replace('#', '');
                                const r = parseInt(hex.substr(0, 2), 16) / 255;
                                const g = parseInt(hex.substr(2, 2), 16) / 255;
                                const b = parseInt(hex.substr(4, 2), 16) / 255;
                                
                                const { rgb } = PDFLib;
                                const color = rgb(r, g, b);
                                
                                // Draw the path as lines
                                for (let i = 0; i < drawing.path.length - 1; i++) {
                                    const start = drawing.path[i];
                                    const end = drawing.path[i + 1];
                                    
                                    // Convert viewport coordinates to PDF coordinates
                                    // PDF coordinates have origin at bottom-left
                                    const pdfX1 = start.x;
                                    const pdfY1 = viewport.height - start.y;
                                    const pdfX2 = end.x;
                                    const pdfY2 = viewport.height - end.y;
                                    
                                    page.drawLine({
                                        start: { x: pdfX1, y: pdfY1 },
                                        end: { x: pdfX2, y: pdfY2 },
                                        thickness: drawing.width,
                                        color: color
                                    });
                                }
                                console.log(`✓ Drawing ${drawIndex + 1} saved for page ${pageNum} (${drawing.path.length} points)`);
                            } catch (drawError) {
                                console.error(`Error saving drawing ${drawIndex + 1} for page ${pageNum}:`, drawError);
                            }
                        }
                    });
                } else {
                    console.warn(`Page index ${pageIndex} out of range for drawings. Total pages: ${pages.length}`);
                }
            }
        }
        
        console.log('All drawings applied, saving images...');
        
        // Save images to PDF
        for (const pageNum in imageEdits) {
            if (imageEdits[pageNum] && imageEdits[pageNum].length > 0) {
                const pageIndex = parseInt(pageNum) - 1;
                if (pageIndex >= 0 && pageIndex < pages.length) {
                    const page = pages[pageIndex];
                    const pdfPage = await pdfDoc.getPage(parseInt(pageNum));
                    const viewport = pdfPage.getViewport({ scale: 1.0 });
                    
                    console.log(`Saving ${imageEdits[pageNum].length} images for page ${pageNum}`);
                    
                    for (const imageEdit of imageEdits[pageNum]) {
                        try {
                            // Embed image in PDF
                            let embeddedImage;
                            if (imageEdit.imageType === 'image/png') {
                                embeddedImage = await pdfLibDoc.embedPng(imageEdit.imageBytes);
                            } else if (imageEdit.imageType === 'image/jpeg' || imageEdit.imageType === 'image/jpg') {
                                embeddedImage = await pdfLibDoc.embedJpg(imageEdit.imageBytes);
                            } else {
                                console.warn('Unsupported image type:', imageEdit.imageType);
                                continue;
                            }
                            
                            // Convert viewport coordinates to PDF coordinates
                            const pdfX = imageEdit.x;
                            const pdfY = viewport.height - imageEdit.y - imageEdit.height;
                            
                            // Draw image on PDF
                            page.drawImage(embeddedImage, {
                                x: pdfX,
                                y: pdfY,
                                width: imageEdit.width,
                                height: imageEdit.height
                            });
                            
                            console.log(`✓ Image saved for page ${pageNum} at (${pdfX}, ${pdfY})`);
                        } catch (imageError) {
                            console.error('Error saving image:', imageError);
                        }
                    }
                }
            }
        }
        
        console.log('All images applied, saving PDF...');
        
        // Save the modified PDF
        console.log('Saving PDF bytes...');
        const pdfBytes = await pdfLibDoc.save();
        console.log('PDF bytes generated, type:', pdfBytes.constructor.name);
        console.log('PDF bytes size:', pdfBytes.byteLength || pdfBytes.length);
        
        // Convert to ArrayBuffer if needed (pdf-lib returns Uint8Array)
        let arrayBuffer;
        if (pdfBytes instanceof Uint8Array) {
            // Convert Uint8Array to ArrayBuffer
            arrayBuffer = pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength);
            console.log('Converted Uint8Array to ArrayBuffer, size:', arrayBuffer.byteLength);
        } else if (pdfBytes instanceof ArrayBuffer) {
            arrayBuffer = pdfBytes;
        } else {
            // Try to convert
            arrayBuffer = new ArrayBuffer(pdfBytes.length);
            new Uint8Array(arrayBuffer).set(pdfBytes);
            console.log('Converted to ArrayBuffer, size:', arrayBuffer.byteLength);
        }
        
        console.log('Calling write-file IPC with path:', targetPath);
        console.log('Path type:', typeof targetPath);
        console.log('Path value:', JSON.stringify(targetPath));
        
        // Ensure we have a valid file path
        if (!targetPath || typeof targetPath !== 'string') {
            throw new Error('Invalid file path: ' + targetPath);
        }
        
        const saveResult = await ipcRenderer.invoke('write-file', targetPath, arrayBuffer);
        console.log('Write-file result:', saveResult);
        
        if (!saveResult) {
            throw new Error('No response from write-file handler');
        }
        
        if (saveResult && saveResult.success) {
            // Wait a moment to ensure file is fully written and flushed to disk
            await new Promise(resolve => setTimeout(resolve, 100));
            
            // Show success message
            const editCount = Object.keys(textEdits).reduce((sum, p) => sum + (textEdits[p]?.length || 0), 0);
            const successMsg = `PDF saved successfully!${editCount > 0 ? ` Applied ${editCount} text edit${editCount > 1 ? 's' : ''}.` : ''}`;
            alert(successMsg);
            currentFilePath = targetPath;
            
            // Save a copy of textEdits before reloading
            const savedEdits = JSON.parse(JSON.stringify(textEdits));
            
            // Reload the PDF to show changes
            console.log('Reloading PDF to show changes...');
            console.log('Reloading from path:', targetPath);
            await loadPdf(targetPath);
            
            // Restore textEdits after reload so the overlay shows the edits
            textEdits = savedEdits;
            
            // Re-render the current page to show the edits
            if (currentPage) {
                await renderPage(currentPage);
            }
        } else {
            const errorMsg = saveResult?.error || 'Unknown error';
            console.error('Save failed:', errorMsg);
            alert('Error saving PDF: ' + errorMsg);
        }
    } catch (error) {
        console.error('Error in savePdf function:', error);
        console.error('Error stack:', error.stack);
        alert('Error saving PDF: ' + (error.message || 'Unknown error'));
    }
}

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) {
        if (e.key === 'o') {
            e.preventDefault();
            openBtn.click();
        } else if (e.key === 's') {
            e.preventDefault();
            if (e.shiftKey) {
                saveAsBtn.click();
            } else {
                saveBtn.click();
            }
        }
    } else if (e.key === 'ArrowLeft' && currentPage > 1) {
        prevPageBtn.click();
    } else if (e.key === 'ArrowRight' && currentPage < totalPages) {
        nextPageBtn.click();
    }
});

// Update overlay positions on scroll and resize
let positionUpdateTimeout;
function schedulePositionUpdate() {
    clearTimeout(positionUpdateTimeout);
    positionUpdateTimeout = setTimeout(() => {
        const pdfPage = document.querySelector('.pdf-page');
        if (pdfPage && pdfDoc) {
            const viewport = pdfPage.viewport || { width: pdfPage.width, height: pdfPage.height };
            updateAnnotationCanvas(viewport.width || pdfPage.width, viewport.height || pdfPage.height);
        }
    }, 50);
}

pdfContainer.addEventListener('scroll', schedulePositionUpdate);
window.addEventListener('resize', schedulePositionUpdate);

// Extract text from PDF page and create editable text items
async function extractAndDisplayText(page, pageNum, viewport) {
    try {
        const textContent = await page.getTextContent();
        
        // Store text items for this page
        // Don't clear if we have edits - we'll merge them
        const hasEdits = textEdits[pageNum] && textEdits[pageNum].length > 0;
        if (!textItems[pageNum]) {
            textItems[pageNum] = [];
        } else if (!hasEdits) {
            // Only clear if there are no edits to preserve
            textItems[pageNum] = [];
        } else {
            // Clear but we'll restore edits after extraction
            textItems[pageNum] = [];
        }
        
        if (!textContent || !textContent.items) {
            console.warn('No text content found on page', pageNum);
            return;
        }
        
        let itemCount = 0;
        
        textContent.items.forEach((item, index) => {
            try {
                if (!item.str || item.str.trim() === '') return; // Skip empty items
                
                // Transform coordinates from PDF space to viewport space
                const tx = item.transform;
                if (!tx || !Array.isArray(tx) || tx.length < 6) {
                    console.warn('Invalid transform for text item', index);
                    return;
                }
                
                // Transform coordinates from PDF space to viewport space
                // The transform matrix: [a, b, c, d, e, f]
                // where (e, f) is the translation (baseline position), and (a, d) are scale factors
                const x = tx[4] || 0;
                const pdfY = tx[5] || 0; // Y in PDF coordinates (bottom-left origin) - this is the baseline
                
                // Get font size from transform matrix
                // tx[0] is horizontal scale, tx[3] is vertical scale (usually same)
                const fontSize = Math.abs(tx[0]) || Math.abs(tx[3]) || 12;
                
                // Extract font information
                const fontName = item.fontName || 'Helvetica';
                // Detect bold and italic more accurately (case-insensitive)
                // Check both the fontName and any font properties
                const fontNameLower = fontName.toLowerCase();
                const isBold = /bold/i.test(fontName) || item.fontWeight === 'bold' || (item.font && /bold/i.test(item.font));
                const isItalic = /italic|oblique/i.test(fontName) || item.fontStyle === 'italic' || (item.font && /italic|oblique/i.test(item.font));
                
                // Set fontFamily to preserve bold/italic information
                let fontFamily = 'normal';
                if (isBold && isItalic) {
                    fontFamily = 'bold-italic';
                } else if (isBold) {
                    fontFamily = 'bold';
                } else if (isItalic) {
                    fontFamily = 'italic';
                }
                
                // Log font extraction for debugging - log ALL fonts to see what we're getting
                console.log(`[Font Extraction] Text: "${item.str.substring(0, 20)}...", Font: "${fontName}", Family: "${fontFamily}", isBold: ${isBold}, isItalic: ${isItalic}`);
                
                // Try to extract color from item (if available)
                let textColor = { r: 0, g: 0, b: 0 }; // Default black
                if (item.color) {
                    textColor = item.color;
                }
                
                // Calculate accurate width based on actual text content
                // Use item.width if available and seems reasonable, otherwise calculate
                // For most fonts, character width is approximately 0.5-0.6 * fontSize
                // But we should use the actual width from PDF.js if available
                let width = item.width;
                
                // If width is not available or seems unreasonable, calculate it
                if (!width || width <= 0 || width > viewport.width * 0.9) {
                    // Calculate based on character count and font size
                    // Different characters have different widths, but average is about 0.5-0.6 * fontSize
                    const avgCharWidth = fontSize * 0.55; // Slightly more accurate average
                    width = item.str.length * avgCharWidth;
                }
                
                // Cap width to viewport width to prevent overflow
                width = Math.min(width, viewport.width * 0.95);
                
                // The height should be the font size
                const height = fontSize;
                
                // Calculate rotation if any
                const rotation = Math.atan2(tx[1], tx[0]) * (180 / Math.PI);
                
                // Convert PDF Y to viewport Y (top-left origin)
                // PDF coordinates: Y=0 at bottom, viewport: Y=0 at top
                // The transform gives us the baseline position in PDF coordinates
                const baselineY = viewport.height - pdfY;
                
                // Calculate text top position
                // The baseline is where text sits - typically at about 80% from the top
                // For most fonts, the baseline is at approximately 0.8 * fontSize from the top
                // So: textTop = baselineY - (fontSize * 0.8)
                // Adjusting to 0.82 for better alignment with actual text rendering
                const textTop = baselineY - (fontSize * 0.82);
                
                // Store the baseline position for more accurate calculations
                const textItem = {
                    text: item.str,
                    x: x,
                    y: textTop, // Top position of text in viewport coordinates
                    baselineY: baselineY, // Baseline position for reference
                    width: width,
                    height: height,
                    fontSize: fontSize,
                    fontName: fontName,
                    fontFamily: fontFamily,
                    textColor: textColor,
                    rotation: rotation || 0,
                    originalIndex: index,
                    transform: tx, // Store original transform for reference
                    dir: item.dir || 'ltr', // Text direction
                    originalPdfY: pdfY, // Store original PDF Y for recalculation
                    originalViewport: { width: viewport.width, height: viewport.height } // Store viewport for zoom recalculation
                };
                
                textItems[pageNum].push(textItem);
                itemCount++;
            } catch (itemError) {
                console.warn('Error processing text item', index, itemError);
                // Continue with next item
            }
        });
        
        console.log(`Extracted ${itemCount} text items from page ${pageNum}`);
        
        // Apply edits to textItems BEFORE creating DOM elements
        // This ensures edited text is shown instead of original
        if (textEdits[pageNum] && textEdits[pageNum].length > 0) {
            applyEditsToTextItems(pageNum);
        }
        
        // Now create DOM elements for all text items (with edits applied)
        textItems[pageNum].forEach(textItem => {
            createTextItemElement(textItem, pageNum);
        });
        
        console.log('Text overlay element:', textOverlay);
        console.log('Text overlay children:', textOverlay.children.length);
        
        // Log first few text items for debugging
        if (textItems[pageNum] && textItems[pageNum].length > 0) {
            console.log('First text item sample:', {
                text: textItems[pageNum][0].text,
                x: textItems[pageNum][0].x,
                y: textItems[pageNum][0].y,
                width: textItems[pageNum][0].width,
                height: textItems[pageNum][0].height
            });
        }
        
        // Force visibility
        textOverlay.style.display = 'block';
        textOverlay.style.visibility = 'visible';
        textOverlay.style.opacity = '1';
        
        // Ensure all text items are visible
        const textItemElements = textOverlay.querySelectorAll('.text-item');
        textItemElements.forEach((item, index) => {
            console.log(`Text item ${index}:`, {
                text: item.textContent,
                left: item.style.left,
                top: item.style.top,
                width: item.style.width,
                height: item.style.height,
                display: window.getComputedStyle(item).display,
                visibility: window.getComputedStyle(item).visibility,
                opacity: window.getComputedStyle(item).opacity
            });
        });
    } catch (error) {
        console.error('Error extracting text:', error);
        // Don't throw - allow PDF to render even if text extraction fails
    }
}

// Create a DOM element for a text item
function createTextItemElement(textItem, pageNum) {
    const pdfPage = document.querySelector('.pdf-page');
    if (!pdfPage) return;
    
    const textDiv = document.createElement('div');
    textDiv.className = 'text-item';
    textDiv.textContent = textItem.text;
    textDiv.dataset.pageNum = pageNum;
    textDiv.dataset.originalText = textItem.text;
    textDiv.dataset.originalIndex = textItem.originalIndex;
    textDiv.title = 'Click to edit text • Double-click for quick edit';
    
    // Store original coordinates for zoom recalculation
    textDiv.dataset.originalX = textItem.x;
    textDiv.dataset.originalY = textItem.y;
    textDiv.dataset.originalPdfY = textItem.originalPdfY;
    textDiv.dataset.originalViewportWidth = textItem.originalViewport.width;
    textDiv.dataset.originalViewportHeight = textItem.originalViewport.height;
    textDiv.dataset.originalFontSize = textItem.fontSize;
    textDiv.dataset.originalWidth = textItem.width;
    textDiv.dataset.originalHeight = textItem.height;
    
    // Position the text item relative to the text overlay (which is positioned over the PDF page)
    // The coordinates are already in viewport space, so we can use them directly
    textDiv.style.position = 'absolute';
    textDiv.style.left = textItem.x + 'px';
    textDiv.style.top = textItem.y + 'px';
    // Use the actual calculated width, but ensure minimum for clickability
    // Don't add extra width - use exactly what was calculated
    textDiv.style.width = Math.max(textItem.width, 20) + 'px';
    textDiv.style.height = Math.max(textItem.height, 14) + 'px'; // Minimum height
    textDiv.style.fontSize = textItem.fontSize + 'px';
    // For new text (originalIndex === -1), show actual text color, otherwise transparent
    if (textItem.originalIndex === -1) {
        // New text - show actual text color
        const color = textItem.textColor;
        if (color && typeof color === 'object') {
            const r = Math.round((color.r || 0) * 255);
            const g = Math.round((color.g || 0) * 255);
            const b = Math.round((color.b || 0) * 255);
            textDiv.style.color = `rgb(${r},${g},${b})`;
        } else {
            textDiv.style.color = '#000000'; // Default black
        }
        // Make background less prominent for new text
        textDiv.style.background = 'rgba(255, 182, 193, 0.2)';
    } else {
        // Existing text - check if it's been edited
        // If edited, show the text color; otherwise transparent
        const isEdited = textEdits[pageNum]?.some(edit => 
            edit.originalIndex === textItem.originalIndex
        );
        
        if (isEdited) {
            // Edited text - show actual text color so it's visible
            const color = textItem.textColor;
            if (color && typeof color === 'object') {
                const r = Math.round((color.r || 0) * 255);
                const g = Math.round((color.g || 0) * 255);
                const b = Math.round((color.b || 0) * 255);
                textDiv.style.color = `rgb(${r},${g},${b})`;
            } else {
                textDiv.style.color = '#000000'; // Default black
            }
            // Mark as edited so it stays visible in all modes
            textDiv.classList.add('edited');
        } else {
            // Original text - transparent with highlight background
            textDiv.style.color = 'transparent';
        }
    }
    // Handle multi-line text - use lineHeight if available, otherwise calculate
    const lineHeight = textItem.lineHeight || (textItem.fontSize * 1.2);
    textDiv.style.lineHeight = lineHeight + 'px';
    textDiv.style.verticalAlign = 'top'; // Align to top
    textDiv.style.boxSizing = 'border-box'; // Include border in size calculation
    textDiv.style.margin = '0'; // Remove any margins
    textDiv.style.padding = '0'; // No padding to avoid offset
    textDiv.style.display = 'block'; // Ensure it's displayed
    textDiv.style.visibility = 'visible'; // Ensure it's visible
    textDiv.style.overflow = 'visible'; // Allow content to be visible
    // Allow line breaks and wrapping for multi-line text
    textDiv.style.whiteSpace = 'pre-wrap'; // Preserve line breaks and wrap text
    textDiv.style.wordWrap = 'break-word'; // Break long words if needed
    textDiv.style.pointerEvents = 'auto'; // Ensure clicks work
    
    // Apply font properties
    textDiv.style.fontFamily = textItem.fontName || 'sans-serif';
    if (textItem.fontFamily === 'bold') {
        textDiv.style.fontWeight = 'bold';
    } else if (textItem.fontFamily === 'italic') {
        textDiv.style.fontStyle = 'italic';
    }
    
    // Apply text color (for visual reference, though text is transparent)
    const color = textItem.textColor;
    if (color && typeof color === 'object') {
        const r = Math.round((color.r || 0) * 255);
        const g = Math.round((color.g || 0) * 255);
        const b = Math.round((color.b || 0) * 255);
        textDiv.dataset.textColor = `rgb(${r},${g},${b})`;
    }
    
    // Apply rotation if any
    if (textItem.rotation && Math.abs(textItem.rotation) > 0.1) {
        textDiv.style.transform = `rotate(${textItem.rotation}deg)`;
        textDiv.style.transformOrigin = 'top left';
    }
    
    // Store all font properties for saving
    textDiv.dataset.fontName = textItem.fontName;
    textDiv.dataset.fontSize = textItem.fontSize;
    textDiv.dataset.fontFamily = textItem.fontFamily;
    textDiv.dataset.textColor = textDiv.dataset.textColor || 'rgb(0,0,0)';
    textDiv.dataset.rotation = textItem.rotation || 0;
    
    // Add drag functionality for text items
    let isDragging = false;
    let hasMoved = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let initialLeft = 0;
    let initialTop = 0;
    
    textDiv.addEventListener('mousedown', (e) => {
        // Only allow dragging when text tool is active
        if (currentTool === 'text') {
            hasMoved = false;
            dragStartX = e.clientX;
            dragStartY = e.clientY;
            initialLeft = parseFloat(textDiv.style.left) || 0;
            initialTop = parseFloat(textDiv.style.top) || 0;
            
            const handleMouseMove = (moveEvent) => {
                const deltaX = Math.abs(moveEvent.clientX - dragStartX);
                const deltaY = Math.abs(moveEvent.clientY - dragStartY);
                
                // If moved more than 3px, start dragging
                if (deltaX > 3 || deltaY > 3) {
                    if (!isDragging) {
                        isDragging = true;
                        hasMoved = true;
                        textDiv.style.cursor = 'grabbing';
                        textDiv.style.zIndex = '1000'; // Bring to front while dragging
                        textDiv.classList.add('dragging');
                        e.preventDefault();
                        e.stopPropagation();
                    }
                    
                    // Calculate new position
                    const currentDeltaX = moveEvent.clientX - dragStartX;
                    const currentDeltaY = moveEvent.clientY - dragStartY;
                    
                    const newLeft = initialLeft + currentDeltaX;
                    const newTop = initialTop + currentDeltaY;
                    
                    // Constrain to text overlay bounds
                    const textOverlayRect = textOverlay.getBoundingClientRect();
                    const minX = 0;
                    const minY = 0;
                    const maxX = textOverlayRect.width - parseFloat(textDiv.style.width);
                    const maxY = textOverlayRect.height - parseFloat(textDiv.style.height);
                    
                    const constrainedX = Math.max(minX, Math.min(maxX, newLeft));
                    const constrainedY = Math.max(minY, Math.min(maxY, newTop));
                    
                    textDiv.style.left = constrainedX + 'px';
                    textDiv.style.top = constrainedY + 'px';
                    
                    moveEvent.preventDefault();
                }
            };
            
            const handleMouseUp = (upEvent) => {
                document.removeEventListener('mousemove', handleMouseMove);
                document.removeEventListener('mouseup', handleMouseUp);
                
                if (isDragging) {
                    // End of drag
                    isDragging = false;
                    textDiv.classList.remove('dragging');
                    textDiv.style.cursor = textItem.originalIndex === -1 ? 'grab' : 'text';
                    textDiv.style.zIndex = '5';
                    
                    // Update stored position
                    const newX = parseFloat(textDiv.style.left);
                    const newY = parseFloat(textDiv.style.top);
                    
                    // Update text item position
                    textItem.x = newX;
                    textItem.y = newY;
                    textDiv.dataset.originalX = newX;
                    textDiv.dataset.originalY = newY;
                    
                    // Update edit position if it exists
                    if (textEdits[pageNum]) {
                        const edit = textEdits[pageNum].find(ed => 
                            (ed.originalIndex === textItem.originalIndex && textItem.originalIndex !== -1) ||
                            (Math.abs(ed.x - initialLeft) < 1 && Math.abs(ed.y - initialTop) < 1 && textItem.originalIndex === -1)
                        );
                        if (edit) {
                            edit.x = newX;
                            edit.y = newY;
                            console.log('Updated text position:', { x: newX, y: newY });
                        }
                    }
                    
                    upEvent.preventDefault();
                    upEvent.stopPropagation();
                } else if (!hasMoved) {
                    // It was just a click, open editor
                    upEvent.stopPropagation();
                    if (currentTool === 'text') {
                        openTextEditor(textDiv, textItem, pageNum);
                    }
                }
            };
            
            document.addEventListener('mousemove', handleMouseMove);
            document.addEventListener('mouseup', handleMouseUp);
        }
    });
    
    // Add double-click handler for quick edit
    textDiv.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (!isDragging) {
            setTool('text');
            openTextEditor(textDiv, textItem, pageNum);
        }
    });
    
    // Add visual feedback for draggable text
    if (textItem.originalIndex === -1) {
        textDiv.style.cursor = 'grab';
        textDiv.title = 'Click to edit • Drag to move';
    } else {
        textDiv.title = 'Click to edit text • Double-click for quick edit • Drag to move';
    }
    
    textOverlay.appendChild(textDiv);
}

// Open text editor for existing text
function openTextEditor(textDiv, textItem, pageNum) {
    // Ensure we're using the current text from the DOM element (which might be edited)
    // or from the textItem (which should be up-to-date)
    const currentText = textDiv.textContent || textItem.text;
    
    // Update textItem.text to match what's displayed (in case of mismatch)
    textItem.text = currentText;
    
    currentEditingTextItem = { textDiv, textItem, pageNum };
    textModalTitle.textContent = '✨ Edit Text';
    textInput.value = currentText;
    textAddBtn.textContent = '💕 Save';
    textModal.classList.add('show');
    textInput.focus();
    textInput.select();
    
    // Highlight the text item being edited
    textDiv.classList.add('editing');
    
    // Ensure the text item is visible (not hidden)
    textDiv.style.display = 'block';
    textDiv.style.visibility = 'visible';
    textDiv.style.opacity = '1';
    
    // Show font selector and populate it with current font
    fontSelectorContainer.style.display = 'flex';
    
    // Determine the current font name for the selector
    // Map the font name to a selector value
    let currentFontValue = 'Helvetica';
    const fontName = textItem.fontName || '';
    const fontFamily = textItem.fontFamily || 'normal';
    
    // Check if there's an existing edit with a custom font
    const existingEdit = textEdits[pageNum]?.find(e => 
        e.originalIndex === textItem.originalIndex
    );
    if (existingEdit && existingEdit.selectedFont) {
        currentFontValue = existingEdit.selectedFont;
    } else {
        // Map font name and family to selector value
        const lowerFontName = fontName.toLowerCase();
        const isBold = fontFamily === 'bold' || fontFamily === 'bold-italic' || /bold/i.test(fontName);
        const isItalic = fontFamily === 'italic' || fontFamily === 'bold-italic' || /italic|oblique/i.test(fontName);
        
        if (/helvetica|arial|sans/i.test(lowerFontName)) {
            currentFontValue = isBold && isItalic ? 'Helvetica-BoldOblique' :
                              isBold ? 'Helvetica-Bold' :
                              isItalic ? 'Helvetica-Oblique' : 'Helvetica';
        } else if (/times|serif/i.test(lowerFontName)) {
            currentFontValue = isBold && isItalic ? 'Times-BoldItalic' :
                              isBold ? 'Times-Bold' :
                              isItalic ? 'Times-Italic' : 'Times-Roman';
        } else if (/courier|mono/i.test(lowerFontName)) {
            currentFontValue = isBold && isItalic ? 'Courier-BoldOblique' :
                              isBold ? 'Courier-Bold' :
                              isItalic ? 'Courier-Oblique' : 'Courier';
        }
    }
    
    fontSelector.value = currentFontValue;
    
    // Update font preview
    updateFontPreview();
    
    // Show font info in placeholder
    const fontInfo = `Font: ${textItem.fontName}, Size: ${Math.round(textItem.fontSize)}pt`;
    textInput.placeholder = `Edit text (${fontInfo})...`;
}

// Edit existing text item
function editTextItem(editInfo, newText) {
    const { textDiv, textItem, pageNum } = editInfo;
    
    // Always store the edit, even if text is the same (in case user wants to revert)
    // Store the edit
    if (!textEdits[pageNum]) {
        textEdits[pageNum] = [];
    }
    
    // Check if edit already exists for this item
    const existingEdit = textEdits[pageNum].find(e => 
        e.originalIndex === textItem.originalIndex && 
        Math.abs(e.x - textItem.x) < 1 && // Allow small floating point differences
        Math.abs(e.y - textItem.y) < 1
    );
    
    // Get selected font from selector - ALWAYS get the current value
    // This ensures we capture the user's selection
    let selectedFont = null;
    if (fontSelector && fontSelector.value) {
        selectedFont = fontSelector.value;
        console.log('[editTextItem] ✓ Selected font from dropdown:', selectedFont);
    } else {
        console.log('[editTextItem] ⚠ Font selector not available, will use font matching');
    }
    
    // Handle multi-line text
    const lines = newText.split('\n');
    const lineHeight = textItem.fontSize * 1.2;
    const maxLineWidth = Math.max(...lines.map(line => line.length * textItem.fontSize * 0.6), textItem.width);
    const totalHeight = lines.length * lineHeight;
    
    if (existingEdit) {
        existingEdit.newText = newText;
        existingEdit.lines = lines;
        existingEdit.height = totalHeight;
        existingEdit.width = maxLineWidth;
        existingEdit.lineHeight = lineHeight;
        // Preserve font properties (especially fontFamily for bold/italic)
        if (textItem.fontFamily) {
            existingEdit.fontFamily = textItem.fontFamily;
        }
        if (textItem.fontName) {
            existingEdit.fontName = textItem.fontName;
        }
        // ALWAYS store the selected font from the dropdown
        // Get it from selector directly to ensure we have the latest value
        const finalSelectedFont = (fontSelector && fontSelector.value) ? fontSelector.value : selectedFont;
        if (finalSelectedFont) {
            existingEdit.selectedFont = finalSelectedFont;
            console.log('[editTextItem] ✓ Saved selectedFont to existing edit:', finalSelectedFont);
        } else {
            console.log('[editTextItem] ⚠ No font selected, keeping existing selectedFont or will use matching');
        }
        // Preserve original position if not already set
        if (existingEdit.originalX === undefined) {
            existingEdit.originalX = textItem.x;
            existingEdit.originalY = textItem.y;
            existingEdit.originalWidth = textItem.width;
            existingEdit.originalHeight = textItem.height;
        }
        console.log('Updated existing edit:', existingEdit);
    } else {
        const newEdit = {
            originalText: textItem.text,
            newText: newText,
            lines: lines,
            x: textItem.x,
            y: textItem.y,
            width: maxLineWidth,
            height: totalHeight,
            fontSize: textItem.fontSize,
            lineHeight: lineHeight,
            fontName: textItem.fontName,
            fontFamily: textItem.fontFamily || 'normal', // Ensure fontFamily is always set
            selectedFont: selectedFont || (fontSelector && fontSelector.value ? fontSelector.value : null), // Store the font selected by the user
            textColor: textItem.textColor,
            rotation: textItem.rotation || 0,
            originalIndex: textItem.originalIndex,
            // Store original position for hiding original text
            originalX: textItem.x,
            originalY: textItem.y,
            originalWidth: textItem.width,
            originalHeight: textItem.height
        };
        textEdits[pageNum].push(newEdit);
        
        // Push to undo stack
        pushToUndoStack({
            type: 'textEdit',
            page: pageNum,
            data: newEdit
        });
        
        console.log('[Edit Created] Added new edit for page', pageNum, ':', {
            text: newEdit.newText.substring(0, 30),
            fontName: newEdit.fontName,
            fontFamily: newEdit.fontFamily,
            fontSize: newEdit.fontSize
        });
    }
    
    // Update text item properties
    textItem.text = newText;
    textItem.lines = lines;
    textItem.height = totalHeight;
    textItem.width = maxLineWidth;
    textItem.lineHeight = lineHeight;
    
    // CRITICAL: Don't change ANY layout properties - just update text content
    // Store the current position - DO NOT CHANGE IT
    const currentTop = parseFloat(textDiv.style.top) || textItem.y;
    const currentLeft = parseFloat(textDiv.style.left) || textItem.x;
    
    // Store ALL original layout properties to preserve them exactly
    // Get from style first (if set), otherwise from computed style
    const computedStyle = window.getComputedStyle(textDiv);
    const originalLineHeight = textDiv.style.lineHeight || computedStyle.lineHeight;
    const originalHeight = textDiv.style.height || computedStyle.height;
    const originalWidth = textDiv.style.width || computedStyle.width;
    
    // ONLY update the text content - don't change anything else yet
    textDiv.textContent = newText;
    textDiv.dataset.originalText = newText;
    
    // Mark as edited so it stays visible in all modes
    textDiv.classList.add('edited');
    
    // Make sure edited text is visible (change color only)
    const color = textItem.textColor;
    if (color && typeof color === 'object') {
        const r = Math.round((color.r || 0) * 255);
        const g = Math.round((color.g || 0) * 255);
        const b = Math.round((color.b || 0) * 255);
        textDiv.style.color = `rgb(${r},${g},${b})`;
    } else {
        textDiv.style.color = '#000000';
    }
    
    // CRITICAL: Keep ALL original layout properties to prevent any shift
    // Don't change line-height, height, or width - keep them exactly as they were
    textDiv.style.lineHeight = originalLineHeight;
    textDiv.style.height = originalHeight;
    // Only update width if new text is significantly longer (but preserve top/left)
    if (maxLineWidth > parseFloat(originalWidth)) {
        textDiv.style.width = maxLineWidth + 'px';
    } else {
        textDiv.style.width = originalWidth;
    }
    
    // Visual feedback - keep border at 1px (same as original)
    textDiv.style.border = '1px solid rgba(255, 107, 157, 0.6)';
    textDiv.style.boxShadow = '0 0 10px rgba(255, 107, 157, 0.5)';
    textDiv.style.background = 'rgba(255, 182, 193, 0.3)';
    
    // CRITICAL: Preserve the EXACT position - absolutely no changes
    textDiv.style.top = currentTop + 'px';
    textDiv.style.left = currentLeft + 'px';
    textDiv.style.boxSizing = 'border-box';
    textDiv.style.margin = '0';
    textDiv.style.padding = '0';
    textDiv.style.verticalAlign = 'top';
    
    // Hide original text by drawing white rectangle on annotation canvas
    // This will be redrawn when the page is rendered, but also do it now
    if (currentViewport) {
        setTimeout(() => {
            hideOriginalTextForEdits(pageNum, currentViewport);
        }, 50);
    }
    
    console.log('Total edits for page', pageNum, ':', textEdits[pageNum].length);
    console.log('Text updated in display:', newText);
}

// Apply edits to textItems data structure (before DOM creation)
function applyEditsToTextItems(pageNum) {
    if (!textEdits[pageNum] || textEdits[pageNum].length === 0) {
        return;
    }
    
    console.log(`Applying ${textEdits[pageNum].length} edits to textItems for page ${pageNum}`);
    
    textEdits[pageNum].forEach(edit => {
        if (edit.originalIndex === -1) {
            // New text - add to textItems
            if (!textItems[pageNum]) {
                textItems[pageNum] = [];
            }
            
            const exists = textItems[pageNum].some(item => 
                item.originalIndex === -1 && 
                Math.abs(item.x - edit.x) < 5 && 
                Math.abs(item.y - edit.y) < 5
            );
            
            if (!exists) {
                const newTextItem = {
                    text: edit.newText,
                    lines: edit.lines || edit.newText.split('\n'),
                    x: edit.x,
                    y: edit.y,
                    width: edit.width,
                    height: edit.height,
                    fontSize: edit.fontSize,
                    lineHeight: edit.lineHeight || (edit.fontSize * 1.2),
                    fontName: edit.fontName,
                    fontFamily: edit.fontFamily,
                    textColor: edit.textColor,
                    rotation: edit.rotation || 0,
                    originalIndex: -1,
                    originalPdfY: 0,
                    originalViewport: currentViewport ? { width: currentViewport.width, height: currentViewport.height } : { width: 0, height: 0 }
                };
                textItems[pageNum].push(newTextItem);
            }
        } else {
            // Edit existing text - find and update textItem
            let textItem = textItems[pageNum]?.find(item => 
                item.originalIndex === edit.originalIndex
            );
            
            // If not found by index, try matching by original text and position
            if (!textItem && edit.originalText) {
                textItem = textItems[pageNum]?.find(item => 
                    item.text === edit.originalText &&
                    Math.abs(item.x - edit.x) < 10 &&
                    Math.abs(item.y - edit.y) < 10
                );
            }
            
            if (textItem) {
                // Update the text item with edited content
                textItem.text = edit.newText;
                textItem.lines = edit.lines || edit.newText.split('\n');
                textItem.height = edit.height;
                textItem.width = edit.width;
                textItem.lineHeight = edit.lineHeight || (edit.fontSize * 1.2);
                // Update position if it was changed (e.g., by dragging)
                if (edit.x !== undefined && edit.y !== undefined) {
                    textItem.x = edit.x;
                    textItem.y = edit.y;
                }
                console.log('Updated textItem:', edit.originalText, '->', edit.newText);
            } else {
                console.warn('Could not find textItem for edit:', edit);
            }
        }
    });
}

// Apply stored edits to a page after rendering (updates DOM elements)
function applyEditsToPage(pageNum) {
    if (!textEdits[pageNum] || textEdits[pageNum].length === 0) {
        return; // No edits for this page
    }
    
    console.log(`Applying ${textEdits[pageNum].length} edits to page ${pageNum}`);
    
    // Apply edits to existing text items and restore new text
    textEdits[pageNum].forEach(edit => {
        if (edit.originalIndex === -1) {
            // This is new text - create it
            const newTextItem = {
                text: edit.newText,
                lines: edit.lines || edit.newText.split('\n'),
                x: edit.x,
                y: edit.y,
                width: edit.width,
                height: edit.height,
                fontSize: edit.fontSize,
                lineHeight: edit.lineHeight || (edit.fontSize * 1.2),
                fontName: edit.fontName,
                fontFamily: edit.fontFamily,
                textColor: edit.textColor,
                rotation: edit.rotation || 0,
                originalIndex: -1,
                originalPdfY: 0,
                originalViewport: currentViewport ? { width: currentViewport.width, height: currentViewport.height } : { width: 0, height: 0 }
            };
            
            // Add to textItems if not already there
            if (!textItems[pageNum]) {
                textItems[pageNum] = [];
            }
            
            // Check if this new text item already exists (by position)
            const exists = textItems[pageNum].some(item => 
                item.originalIndex === -1 && 
                Math.abs(item.x - edit.x) < 5 && 
                Math.abs(item.y - edit.y) < 5
            );
            
            // Also check DOM
            const allTextDivs = textOverlay.querySelectorAll(`[data-page-num="${pageNum}"]`);
            const existsInDOM = Array.from(allTextDivs).some(div => 
                div.dataset.originalIndex === '-1' &&
                Math.abs(parseFloat(div.style.left) - edit.x) < 5 &&
                Math.abs(parseFloat(div.style.top) - edit.y) < 5
            );
            
            if (!exists && !existsInDOM) {
                textItems[pageNum].push(newTextItem);
                createTextItemElement(newTextItem, pageNum);
                console.log('Restored new text item:', newTextItem.text);
            }
        } else {
            // This is an edit to existing text - find and update the text item
            // Try to match by originalIndex first, then by original text and position
            let textItem = textItems[pageNum]?.find(item => 
                item.originalIndex === edit.originalIndex
            );
            
            // If not found by index, try matching by original text and position
            if (!textItem && edit.originalText) {
                textItem = textItems[pageNum]?.find(item => 
                    item.text === edit.originalText &&
                    Math.abs(item.x - edit.x) < 10 &&
                    Math.abs(item.y - edit.y) < 10
                );
            }
            
            if (textItem) {
                // Text item was already updated by applyEditsToTextItems
                // Just add visual feedback to DOM element
                const textDivs = textOverlay.querySelectorAll(`[data-page-num="${pageNum}"]`);
                const textDiv = Array.from(textDivs).find(div => 
                    div.dataset.originalIndex === String(textItem.originalIndex)
                );
                
                if (textDiv) {
                    // Update position if it was changed (e.g., by dragging)
                    if (edit.x !== undefined && edit.y !== undefined) {
                        textDiv.style.left = edit.x + 'px';
                        textDiv.style.top = edit.y + 'px';
                        textDiv.dataset.originalX = edit.x;
                        textDiv.dataset.originalY = edit.y;
                        // Also update textItem position
                        textItem.x = edit.x;
                        textItem.y = edit.y;
                    }
                    
                    // Ensure text content matches (should already be correct)
                    if (textDiv.textContent !== edit.newText) {
                        textDiv.textContent = edit.newText;
                        textDiv.style.height = edit.height + 'px';
                        textDiv.style.width = edit.width + 'px';
                        textDiv.style.lineHeight = (edit.lineHeight || edit.fontSize * 1.2) + 'px';
                        textDiv.dataset.originalText = edit.newText;
                    }
                    
                    // Make sure edited text is visible (not transparent)
                    const color = textItem.textColor;
                    if (color && typeof color === 'object') {
                        const r = Math.round((color.r || 0) * 255);
                        const g = Math.round((color.g || 0) * 255);
                        const b = Math.round((color.b || 0) * 255);
                        textDiv.style.color = `rgb(${r},${g},${b})`;
                    } else {
                        textDiv.style.color = '#000000'; // Default black
                    }
                    
                    // Apply visual feedback
                    textDiv.style.border = '2px solid #ff6b9d';
                    textDiv.style.boxShadow = '0 0 10px rgba(255, 107, 157, 0.5)';
                    textDiv.style.background = 'rgba(255, 182, 193, 0.3)';
                    
                    console.log('Applied visual feedback for edit:', edit.originalText, '->', edit.newText);
                }
            } else {
                console.warn('Could not find text item for edit:', edit);
            }
        }
    });
    
    console.log(`Applied edits to page ${pageNum}`);
}

// Find nearest text item to a click position and return its properties
function findNearestTextProperties(clickX, clickY) {
    if (!textItems[currentPage] || textItems[currentPage].length === 0) {
        return null;
    }
    
    let nearestItem = null;
    let minDistance = Infinity;
    
    textItems[currentPage].forEach(item => {
        // Calculate center of text item
        const centerX = item.x + (item.width / 2);
        const centerY = item.y + (item.height / 2);
        
        // Calculate distance from click to text center
        const distance = Math.sqrt(
            Math.pow(clickX - centerX, 2) + Math.pow(clickY - centerY, 2)
        );
        
        if (distance < minDistance) {
            minDistance = distance;
            nearestItem = item;
        }
    });
    
    // Only return properties if we found a reasonably close text item (within 200px)
    if (nearestItem && minDistance < 200) {
        return {
            fontName: nearestItem.fontName,
            fontSize: nearestItem.fontSize,
            fontFamily: nearestItem.fontFamily,
            textColor: nearestItem.textColor
        };
    }
    
    return null;
}

// Convert image to PNG if needed (for formats not supported by pdf-lib)
async function convertImageToPng(imageFile) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const imageUrl = URL.createObjectURL(imageFile);
        
        img.onload = () => {
            try {
                // Create canvas to convert image
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                
                // Draw image to canvas
                ctx.drawImage(img, 0, 0);
                
                // Convert to PNG blob
                canvas.toBlob((blob) => {
                    URL.revokeObjectURL(imageUrl);
                    if (blob) {
                        blob.arrayBuffer().then(arrayBuffer => {
                            resolve({
                                arrayBuffer: arrayBuffer,
                                imageType: 'image/png',
                                width: img.width,
                                height: img.height
                            });
                        }).catch(reject);
                    } else {
                        reject(new Error('Failed to convert image to PNG'));
                    }
                }, 'image/png');
            } catch (error) {
                URL.revokeObjectURL(imageUrl);
                reject(error);
            }
        };
        
        img.onerror = () => {
            URL.revokeObjectURL(imageUrl);
            reject(new Error('Failed to load image'));
        };
        
        img.src = imageUrl;
    });
}

// Place image on PDF
async function placeImageOnPdf(imageFile, x, y, pageNum) {
    try {
        console.log('Placing image:', imageFile.name, 'Type:', imageFile.type);
        
        // Check if image format is supported by pdf-lib (PNG, JPEG)
        const supportedTypes = ['image/png', 'image/jpeg', 'image/jpg'];
        const needsConversion = !supportedTypes.includes(imageFile.type);
        
        let arrayBuffer;
        let imageType;
        let imgWidth, imgHeight;
        
        if (needsConversion) {
            console.log('Converting image to PNG (format not directly supported by pdf-lib)');
            // Convert to PNG using canvas
            const converted = await convertImageToPng(imageFile);
            arrayBuffer = converted.arrayBuffer;
            imageType = converted.imageType;
            imgWidth = converted.width;
            imgHeight = converted.height;
        } else {
            // Use original image
            arrayBuffer = await imageFile.arrayBuffer();
            imageType = imageFile.type;
            
            // Get dimensions by loading image
            const img = new Image();
            const imageUrl = URL.createObjectURL(imageFile);
            
            await new Promise((resolve, reject) => {
                img.onload = () => {
                    imgWidth = img.width;
                    imgHeight = img.height;
                    URL.revokeObjectURL(imageUrl);
                    resolve();
                };
                img.onerror = () => {
                    URL.revokeObjectURL(imageUrl);
                    reject(new Error('Failed to load image dimensions'));
                };
                img.src = imageUrl;
            });
        }
        
        // Default size (can be adjusted)
        const defaultWidth = 200;
        const defaultHeight = (imgHeight / imgWidth) * defaultWidth;
        
        // Store image edit
        if (!imageEdits[pageNum]) {
            imageEdits[pageNum] = [];
        }
        
        const imageEdit = {
            x: x,
            y: y,
            width: defaultWidth,
            height: defaultHeight,
            imageBytes: arrayBuffer,
            imageType: imageType,
            originalWidth: imgWidth,
            originalHeight: imgHeight,
            originalType: imageFile.type // Keep track of original type for display
        };
        
        imageEdits[pageNum].push(imageEdit);
        
        // Display image on overlay
        displayImageOnOverlay(imageEdit, pageNum);
        
        console.log('Image placed on page', pageNum, 'at', x, y, 'Size:', defaultWidth, 'x', defaultHeight);
        selectedImageFile = null; // Reset after placement
        // Keep image tool active so user can drag/resize immediately
        setTool('image');
    } catch (error) {
        console.error('Error placing image:', error);
        alert('Error placing image: ' + error.message);
    }
}

// Display image on overlay
function displayImageOnOverlay(imageEdit, pageNum) {
    const pdfPage = document.querySelector('.pdf-page');
    if (!pdfPage) {
        console.warn('PDF page not found, cannot display image');
        return;
    }
    
    // Create image element
    const imgElement = document.createElement('img');
    
    // Use original type for display if available, otherwise use stored type
    const displayType = imageEdit.originalType || imageEdit.imageType;
    const blob = new Blob([imageEdit.imageBytes], { type: displayType });
    const imageUrl = URL.createObjectURL(blob);
    
    imgElement.src = imageUrl;
    imgElement.style.position = 'absolute';
    imgElement.style.left = imageEdit.x + 'px';
    imgElement.style.top = imageEdit.y + 'px';
    imgElement.style.width = imageEdit.width + 'px';
    imgElement.style.height = imageEdit.height + 'px';
    imgElement.style.zIndex = '6';
    imgElement.style.pointerEvents = 'auto';
    imgElement.style.cursor = 'move';
    imgElement.style.border = '2px dashed rgba(96, 165, 250, 0.5)';
    imgElement.style.borderRadius = '4px';
    imgElement.style.objectFit = 'contain'; // Ensure image fits within bounds
    imgElement.className = 'pdf-image';
    imgElement.dataset.pageNum = pageNum;
    
    // Handle image load errors
    imgElement.onerror = () => {
        console.error('Failed to load image for display');
        imgElement.style.background = 'rgba(255, 0, 0, 0.2)';
        imgElement.style.display = 'flex';
        imgElement.style.alignItems = 'center';
        imgElement.style.justifyContent = 'center';
        imgElement.innerHTML = '<span style="color: red; font-size: 12px;">Image Error</span>';
    };
    
    imgElement.onload = () => {
        console.log('Image loaded successfully for display');
    };
    
    // Create wrapper div for image with resize handles
    const imageWrapper = document.createElement('div');
    imageWrapper.className = 'image-wrapper';
    imageWrapper.style.position = 'absolute';
    imageWrapper.style.left = imageEdit.x + 'px';
    imageWrapper.style.top = imageEdit.y + 'px';
    imageWrapper.style.width = imageEdit.width + 'px';
    imageWrapper.style.height = imageEdit.height + 'px';
    imageWrapper.style.zIndex = '6';
    imageWrapper.dataset.pageNum = pageNum;
    
    // Set image index - use temp index if set (during restoration), otherwise use array length
    const imageIndex = imageEdit._tempIndex !== undefined ? imageEdit._tempIndex : (imageEdits[pageNum].findIndex(img => img === imageEdit));
    const finalIndex = (imageIndex >= 0 ? imageIndex : imageEdits[pageNum].length - 1).toString();
    imageWrapper.dataset.imageIndex = finalIndex;
    imgElement.dataset.imageIndex = finalIndex;
    
    // Update imgElement styles for wrapper
    imgElement.style.position = 'relative';
    imgElement.style.left = '0';
    imgElement.style.top = '0';
    imgElement.style.width = '100%';
    imgElement.style.height = '100%';
    imgElement.style.margin = '0';
    imgElement.style.padding = '0';
    
    // Append image to wrapper
    imageWrapper.appendChild(imgElement);
    
    // Add resize handles
    const handles = ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'];
    handles.forEach(handle => {
        const handleEl = document.createElement('div');
        handleEl.className = `resize-handle resize-handle-${handle}`;
        handleEl.dataset.handle = handle;
        // Only show handles when Image tool is active
        handleEl.style.display = currentTool === 'image' ? 'block' : 'none';
        imageWrapper.appendChild(handleEl);
    });
    
    // Drag functionality
    let isDragging = false;
    let isResizing = false;
    let resizeHandle = null;
    let dragStartX = 0;
    let dragStartY = 0;
    let initialLeft = 0;
    let initialTop = 0;
    let initialWidth = 0;
    let initialHeight = 0;
    let aspectRatio = imageEdit.originalWidth / imageEdit.originalHeight;
    
    // Handle mousedown on wrapper (for dragging) or resize handles (for resizing)
    imageWrapper.addEventListener('mousedown', (e) => {
        const handle = e.target.dataset.handle;
        
        if (handle) {
            // Resizing - activate image tool if not already active
            if (currentTool !== 'image') {
                setTool('image');
            }
            isResizing = true;
            resizeHandle = handle;
            dragStartX = e.clientX;
            dragStartY = e.clientY;
            initialLeft = parseFloat(imageWrapper.style.left);
            initialTop = parseFloat(imageWrapper.style.top);
            initialWidth = parseFloat(imageWrapper.style.width);
            initialHeight = parseFloat(imageWrapper.style.height);
            imageWrapper.style.opacity = '0.8';
            e.preventDefault();
            e.stopPropagation();
        } else if (e.target === imgElement || e.target === imageWrapper) {
            // Dragging - activate image tool if not already active
            if (currentTool !== 'image') {
                setTool('image');
            }
            isDragging = true;
            dragStartX = e.clientX;
            dragStartY = e.clientY;
            initialLeft = parseFloat(imageWrapper.style.left);
            initialTop = parseFloat(imageWrapper.style.top);
            imageWrapper.style.opacity = '0.7';
            e.preventDefault();
            e.stopPropagation();
        }
    });
    
    // Handle mousemove for both dragging and resizing
    const handleMouseMove = (e) => {
        if (isResizing && resizeHandle) {
            const deltaX = e.clientX - dragStartX;
            const deltaY = e.clientY - dragStartY;
            
            let newWidth = initialWidth;
            let newHeight = initialHeight;
            let newLeft = initialLeft;
            let newTop = initialTop;
            
            // Calculate new dimensions based on handle
            if (resizeHandle.includes('e')) {
                newWidth = Math.max(50, initialWidth + deltaX);
            }
            if (resizeHandle.includes('w')) {
                newWidth = Math.max(50, initialWidth - deltaX);
                newLeft = initialLeft + deltaX;
            }
            if (resizeHandle.includes('s')) {
                newHeight = Math.max(50, initialHeight + deltaY);
            }
            if (resizeHandle.includes('n')) {
                newHeight = Math.max(50, initialHeight - deltaY);
                newTop = initialTop + deltaY;
            }
            
            // Maintain aspect ratio for corner handles
            if (['nw', 'ne', 'sw', 'se'].includes(resizeHandle)) {
                const newAspectRatio = newWidth / newHeight;
                if (Math.abs(newAspectRatio - aspectRatio) > 0.1) {
                    // Adjust to maintain aspect ratio
                    if (resizeHandle.includes('e') || resizeHandle.includes('w')) {
                        newHeight = newWidth / aspectRatio;
                        if (resizeHandle.includes('n')) {
                            newTop = initialTop + (initialHeight - newHeight);
                        }
                    } else {
                        newWidth = newHeight * aspectRatio;
                        if (resizeHandle.includes('w')) {
                            newLeft = initialLeft + (initialWidth - newWidth);
                        }
                    }
                }
            }
            
            // Constrain within PDF page bounds
            const pdfPageRect = pdfPage.getBoundingClientRect();
            const maxWidth = pdfPageRect.width - newLeft;
            const maxHeight = pdfPageRect.height - newTop;
            
            newWidth = Math.min(newWidth, maxWidth);
            newHeight = Math.min(newHeight, maxHeight);
            
            if (newLeft < 0) {
                newWidth += newLeft;
                newLeft = 0;
                newHeight = newWidth / aspectRatio;
            }
            if (newTop < 0) {
                newHeight += newTop;
                newTop = 0;
                newWidth = newHeight * aspectRatio;
            }
            
            // Apply new dimensions
            imageWrapper.style.width = newWidth + 'px';
            imageWrapper.style.height = newHeight + 'px';
            imageWrapper.style.left = newLeft + 'px';
            imageWrapper.style.top = newTop + 'px';
            
        } else if (isDragging) {
            const deltaX = e.clientX - dragStartX;
            const deltaY = e.clientY - dragStartY;
            const newLeft = initialLeft + deltaX;
            const newTop = initialTop + deltaY;
            
            // Constrain within PDF page bounds
            const pdfPageRect = pdfPage.getBoundingClientRect();
            const maxLeft = pdfPageRect.width - parseFloat(imageWrapper.style.width);
            const maxTop = pdfPageRect.height - parseFloat(imageWrapper.style.height);
            
            imageWrapper.style.left = Math.max(0, Math.min(newLeft, maxLeft)) + 'px';
            imageWrapper.style.top = Math.max(0, Math.min(newTop, maxTop)) + 'px';
        }
    };
    
    document.addEventListener('mousemove', handleMouseMove);
    
    // Handle mouseup
    const handleMouseUp = () => {
        if (isDragging || isResizing) {
            isDragging = false;
            isResizing = false;
            resizeHandle = null;
            imageWrapper.style.opacity = '1';
            
            // Update image edit position and size
            const imageIndex = parseInt(imageWrapper.dataset.imageIndex);
            if (imageEdits[pageNum] && imageEdits[pageNum][imageIndex]) {
                imageEdits[pageNum][imageIndex].x = parseFloat(imageWrapper.style.left);
                imageEdits[pageNum][imageIndex].y = parseFloat(imageWrapper.style.top);
                imageEdits[pageNum][imageIndex].width = parseFloat(imageWrapper.style.width);
                imageEdits[pageNum][imageIndex].height = parseFloat(imageWrapper.style.height);
                console.log('Image updated:', imageEdits[pageNum][imageIndex]);
            }
        }
    };
    
    document.addEventListener('mouseup', handleMouseUp);
    
    // Add delete on right-click
    imageWrapper.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (confirm('Delete this image?')) {
            const imageIndex = parseInt(imageWrapper.dataset.imageIndex);
            if (imageEdits[pageNum] && imageEdits[pageNum][imageIndex]) {
                imageEdits[pageNum].splice(imageIndex, 1);
            }
            imageWrapper.remove();
        }
    });
    
    // Append wrapper to text overlay
    textOverlay.appendChild(imageWrapper);
    
    // Update dataset.imageIndex to match current array index
    const currentIndex = imageEdits[pageNum].length - 1;
    imgElement.dataset.imageIndex = currentIndex.toString();
}

// Click on PDF page to add new text
pdfViewer.addEventListener('click', (e) => {
    if (currentTool === 'text' && e.target.classList.contains('pdf-page') && !e.target.closest('.text-item')) {
        // Get click position relative to text overlay
        const textOverlayRect = textOverlay.getBoundingClientRect();
        const clickX = e.clientX - textOverlayRect.left;
        const clickY = e.clientY - textOverlayRect.top;
        
        // Find nearest text properties
        newTextProperties = findNearestTextProperties(clickX, clickY);
        
        // Store click position for new text
        newTextClickPosition = { x: clickX, y: clickY };
        
        textModalTitle.textContent = '✨ Add New Text';
        currentEditingTextItem = null;
        
        // Show font size control for new text
        newTextControls.style.display = 'flex';
        
        // Set default font size from detected properties or default
        const defaultFontSize = newTextProperties?.fontSize || 16;
        newTextFontSize.value = Math.round(defaultFontSize);
        newTextFontSizeDisplay.textContent = Math.round(defaultFontSize) + 'pt';
        
        // Update placeholder with detected font info if available
        if (newTextProperties) {
            const fontInfo = `Font: ${newTextProperties.fontName}, Size: ${Math.round(newTextProperties.fontSize)}pt`;
            textInput.placeholder = `Enter text here (${fontInfo})...`;
        } else {
            textInput.placeholder = 'Enter text here...';
        }
        
        textAddBtn.textContent = '✨ Add';
        textModal.classList.add('show');
        textInput.value = '';
        textInput.focus();
    } else if (currentTool === 'image' && selectedImageFile && e.target.classList.contains('pdf-page')) {
        // Place image on PDF
        const pdfPage = e.target;
        const pdfPageRect = pdfPage.getBoundingClientRect();
        const clickX = e.clientX - pdfPageRect.left;
        const clickY = e.clientY - pdfPageRect.top;
        
        placeImageOnPdf(selectedImageFile, clickX, clickY, currentPage);
    }
});

