const fs = require('fs');
const path = require('path');
const root = path.normalize(__dirname);
const exec = require('child_process').exec;

// create file called newfile.txt
// code goes here...

const newFile = function(directory = root, filename = "newfile.txt", content = "New file content") {
    try {
        const file = path.join(directory, filename);
        fs.writeFileSync(file, content, 'utf8');
        console.log(`File ${file} created successfully!`);
    } catch (err) {
        console.error('Error writing file:', err);
    }
}


const listFiles = function(directory = root) {
    try {
        let files = fs.readdirSync(directory);
        let filenames = []
        files.forEach((file) => {
            filenames.push(file)
        });
        console.log(filenames.join(', '))
    }
    catch (e) {
        console.log(`Could not read ${directory}`)
    }
}

const listFilesStdout = function() {
    exec('ls', (error, stdout, stderr) => {
        if (error) {
            console.error(`exec error: ${error}`);
            return;
        }

        const files = stdout.trim().split('\n');
        console.log(files.join(', '));
    });
}


const main = function() {
    newFile()
    listFilesStdout()
}