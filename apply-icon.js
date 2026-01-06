const { rcedit } = require('rcedit');
const path = require('path');

const exePath = path.join(__dirname, 'dist', 'win-unpacked', 'Kai PDF Editor.exe');
const iconPath = path.join(__dirname, 'assets', 'logo.ico');

console.log('Applying custom icon to executable...');
console.log('Executable:', exePath);
console.log('Icon:', iconPath);

async function applyIcon() {
    try {
        await rcedit(exePath, {
            icon: iconPath,
            'version-string': {
                'ProductName': 'Kai PDF Editor',
                'FileDescription': 'Kai PDF Editor - Modern PDF Editing Application',
                'CompanyName': 'Joe',
                'LegalCopyright': 'Copyright © 2024 Joe',
                'OriginalFilename': 'Kai PDF Editor.exe'
            },
            'file-version': '1.0.0',
            'product-version': '1.0.0'
        });
        console.log('✓ Icon applied successfully to executable!');
    } catch (err) {
        console.error('✗ Error applying icon:', err);
        process.exit(1);
    }
}

applyIcon();
